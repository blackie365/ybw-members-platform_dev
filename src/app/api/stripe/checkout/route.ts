import { NextResponse } from 'next/server';
import Stripe from 'stripe';
import { auth, currentUser } from '@clerk/nextjs/server';
import { getMemberStore } from '@/features/members/server';
import { getSinglePost } from '@/lib/ghost';
import { isEventMember, resolveEventPrice } from '@/lib/event-pricing';
import {
  getPgEventStore,
  getPgEventAttendeeStore,
  getPgEventTicketStore,
} from '@/features/events/server/pg-events-store';

export async function POST(request: Request) {
  try {
    const { userId } = await auth();
    const clerkUser = userId ? await currentUser() : null;
    const clerkEmail = clerkUser?.primaryEmailAddress?.emailAddress || '';

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
    }
    const { 
      postSlug, 
      plan, 
      cycle = 'monthly',
      quantity = 1,
      guestInfo = '',
      customerEmail = '',
      customerFirstName = '',
    } = body;

    // Resolve the purchaser's email: explicit body field wins, then Clerk account.
    const userEmail: string =
      (typeof customerEmail === 'string' && customerEmail.trim()) || clerkEmail || '';
    const displayName: string =
      (typeof customerFirstName === 'string' && customerFirstName.trim()) ||
      (clerkUser ? `${clerkUser.firstName || ''} ${clerkUser.lastName || ''}`.trim() : '') ||
      'Guest';

    // If the request specifies a subscription plan (e.g. Premium Member) a Clerk
    // account is required so the subscription can be attached.
    if (plan === 'premium') {
      if (!userId) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
      if (cycle !== 'monthly' && cycle !== 'annually') {
        return NextResponse.json({ error: 'Invalid billing cycle.' }, { status: 400 });
      }

      // Check if Stripe key is available
      if (!process.env.STRIPE_SECRET_KEY) {
        return NextResponse.json({ error: 'Payments are temporarily unavailable.' }, { status: 503 });
      }

      // Initialize Stripe
      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, {
        apiVersion: '2023-10-16' as any, // Using stable typing
      });

      // We must use the absolute origin because Stripe requires a fully qualified URL for success/cancel redirects.
      const origin = process.env.NEXT_PUBLIC_SITE_URL || 'https://yorkshirebusinesswoman.co.uk';

      // Ensure origin does not have a trailing slash
      const cleanOrigin = origin.replace(/\/$/, '');

      const priceId = cycle === 'annually'
        ? (process.env.STRIPE_ANNUAL_PRICE_ID || 'price_1TWbKFLZwCrAHQYP9gKzdpvx')
        : (process.env.STRIPE_MONTHLY_PRICE_ID || 'price_1TVHicLZwCrAHQYPLXqio8Bi')

      let stripeCustomerId: string | undefined;
      const existing = await getMemberStore().getMemberByClerkId(userId);
      if (existing?.stripeCustomerId && typeof existing.stripeCustomerId === 'string') {
        stripeCustomerId = existing.stripeCustomerId;
      }

      const session = await stripe.checkout.sessions.create({
        payment_method_types: ['card'],
        ...(stripeCustomerId ? { customer: stripeCustomerId } : { customer_email: clerkEmail || undefined }),
        line_items: [{
          price: priceId,
          quantity: 1,
        }],
        mode: 'subscription',
        success_url: `${cleanOrigin}/dashboard?success=subscription_active`,
        cancel_url: `${cleanOrigin}/membership`,
        metadata: { userId, plan, cycle }
      });
      return NextResponse.json({ url: session.url });
    }

    // Otherwise, the event-ticket checkout: guests are allowed. Email is required
    // so Stripe can send the receipt and we can record the RSVP.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(userEmail) || userEmail.length > 254) {
      return NextResponse.json({ error: 'A valid email address is required.' }, { status: 400 });
    }

    if (typeof postSlug !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(postSlug) || postSlug.length > 200) {
      return NextResponse.json({ error: 'Invalid event slug.' }, { status: 400 });
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
      return NextResponse.json({ error: 'Quantity must be a whole number between 1 and 10.' }, { status: 400 });
    }
    if (typeof guestInfo !== 'string' || guestInfo.length > 500) {
      return NextResponse.json({ error: 'Guest information must be at most 500 characters.' }, { status: 400 });
    }

    // Never trust browser-supplied prices, discount flags, titles or post IDs.
    const eventResult = await getPgEventStore().get(postSlug);
    if (!eventResult.success) {
      return NextResponse.json({ error: 'Event is unavailable for booking.' }, { status: 404 });
    }
    const event = eventResult.data;
    if (event.ticketCardEnabled !== true || event.status !== 'published') {
      return NextResponse.json({ error: 'This event is not open for booking.' }, { status: 409 });
    }
    const profileData = userId
      ? await getMemberStore().getMemberByClerkId(userId, { includeInvisible: true })
      : null;
    const eligibleMember = Boolean(userId && isEventMember(profileData));
    if (event.accessLevel === 'members-only' && !eligibleMember) {
      return NextResponse.json({ error: 'Membership is required to book this event.' }, { status: 403 });
    }
    const post = event.price === undefined || !event.title
      ? await getSinglePost(postSlug)
      : null;
    const pricing = resolveEventPrice(event, post?.tags || [], eligibleMember);
    if (!pricing) {
      return NextResponse.json({ error: 'Pricing is unavailable for this event.' }, { status: 409 });
    }
    const postId = post?.id || event.id || postSlug;
    const postTitle = event.title || post?.title || postSlug;
    const { amount: unitAmount, standardAmount, hasMemberDiscount } = pricing;
    const totalAmount = unitAmount + (quantity - 1) * standardAmount;

    // We must use the absolute origin because Stripe requires a fully qualified URL for success/cancel redirects.
    const origin = process.env.NEXT_PUBLIC_SITE_URL || 'https://yorkshirebusinesswoman.co.uk';

    // Ensure origin does not have a trailing slash
    const cleanOrigin = origin.replace(/\/$/, '');

    // Handle FREE tickets (no Stripe required)
    if (totalAmount === 0) {
      // Try to look up a richer profile when a Clerk user exists; otherwise use
      // the display name/email from the request body.
      let attendeeName = displayName;
      let attendeeImage = '';
      let attendeeCompany = '';
      let attendeeUid: string = userId || '';
      let attendeeKey: string = userId || '';
      if (profileData) {
        if (profileData.firstName) {
          attendeeName = `${profileData.firstName} ${profileData.lastName || ''}`.trim() || attendeeName;
        }
        attendeeImage = String(profileData.profileImage || '');
        attendeeCompany = String(profileData.companyName || profileData['Company'] || '');
      }

      // For anonymous guests: use a stable email-based doc key so repeat RSVPs
      // collapse into one record instead of creating new docs every attempt.
      if (!attendeeKey) {
        const emailKey = encodeURIComponent(userEmail.toLowerCase().trim());
        attendeeKey = `guest:${emailKey}`;
      }

      const ticketQty = quantity;
      const emailNorm = userEmail.toLowerCase().trim();
      const nowIso = new Date().toISOString();

      const attendeeData: Record<string, unknown> = {
        uid: attendeeUid || undefined,
        email: emailNorm,
        name: attendeeName,
        image: attendeeImage,
        company: attendeeCompany,
        timestamp: nowIso,
        ticketType: 'free',
        quantity: ticketQty,
        guestInfo: guestInfo || '',
      };

      await getPgEventAttendeeStore().upsert(postSlug, attendeeKey, attendeeData, {
        userId: attendeeUid || undefined,
        email: emailNorm,
        hasTicket: true,
      });

      await getPgEventTicketStore().create({
        eventSlug: postSlug,
        userId: attendeeUid || undefined,
        email: emailNorm,
        amountPaid: 0,
        currency: 'GBP',
        purchasedAt: nowIso,
        paymentStatus: 'paid_free',
        ticketQuantity: ticketQty,
        data: {
          ticketType: 'free',
          guestInfo: guestInfo || '',
          customerFirstName: customerFirstName || (profileData?.firstName as string) || '',
          postId,
          postTitle,
          quantity: ticketQty,
          attendeeName,
        },
      });

      // Instead of returning a URL to redirect to, just return a success flag
      return NextResponse.json({ success: true, free: true });
    }

    // Missing payment configuration must not masquerade as a successful booking.
    if (!process.env.STRIPE_SECRET_KEY) {
      return NextResponse.json({ error: 'Payments are temporarily unavailable.' }, { status: 503 });
    }
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, {
      apiVersion: '2023-10-16' as any,
    });
    const qty = quantity;
    const items = [];

    // Member discount only applies if there actually is a signed-in Clerk user
    // (so a matching membership profile exists) AND the event has a member rate.
    // Unauthenticated buyers always pay the standard rate for every ticket.
    const canApplyMemberDiscount = hasMemberDiscount && qty > 1;

    if (canApplyMemberDiscount) {
      // 1 Member ticket, remainder are standard guest tickets
      items.push({
        price_data: { 
          currency: 'gbp', 
          product_data: { name: `Member Ticket for: ${postTitle}` }, 
          unit_amount: unitAmount 
        },
        quantity: 1,
      });
      items.push({
        price_data: { 
          currency: 'gbp', 
          product_data: { name: `Guest Ticket for: ${postTitle}` }, 
          unit_amount: standardAmount 
        },
        quantity: qty - 1,
      });
    } else {
      // Just standard checkout
      items.push({
        price_data: { 
          currency: 'gbp', 
          product_data: { name: `Ticket for: ${postTitle}` }, 
          unit_amount: unitAmount 
        },
        quantity: qty,
      });
    }

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      customer_email: userEmail || undefined,
      line_items: items,
      mode: 'payment',
      success_url: `${cleanOrigin}/news/${postSlug}?success=ticket_purchased`,
      cancel_url: `${cleanOrigin}/news/${postSlug}?canceled=true`,
      metadata: { 
        postId, 
        postSlug, 
        ...(userId ? { userId } : { guestEmail: userEmail.toLowerCase().trim(), guestName: displayName.substring(0, 200) }),
        quantity: qty.toString(),
        guestInfo: typeof guestInfo === 'string' ? guestInfo.substring(0, 500) : '' // Stripe metadata has 500 char limit
      } 
    });

    return NextResponse.json({ url: session.url });

  } catch (error: any) {
    console.error('Stripe API error:', error);
    return NextResponse.json({ error: 'Failed to create checkout session.' }, { status: 500 });
  }
}
