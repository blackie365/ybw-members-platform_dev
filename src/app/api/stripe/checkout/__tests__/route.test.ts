import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  currentUser: vi.fn(),
  getMember: vi.fn(),
  getEvent: vi.fn(),
  getPost: vi.fn(),
  createSession: vi.fn(),
  upsertAttendee: vi.fn(),
  createTicket: vi.fn(),
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: mocks.auth, currentUser: mocks.currentUser }));
vi.mock('@/lib/ghost', () => ({ getSinglePost: mocks.getPost }));
vi.mock('@/features/members/server', () => ({
  getMemberStore: () => ({ getMemberByClerkId: mocks.getMember }),
}));
vi.mock('@/features/events/server/pg-events-store', () => ({
  getPgEventStore: () => ({ get: mocks.getEvent }),
  getPgEventAttendeeStore: () => ({ upsert: mocks.upsertAttendee }),
  getPgEventTicketStore: () => ({ create: mocks.createTicket }),
}));
vi.mock('stripe', () => ({
  default: class {
    checkout = { sessions: { create: mocks.createSession } };
  },
}));

import { POST } from '../route';

const event = {
  id: 'networking-lunch',
  title: 'Networking Lunch',
  price: 50,
  memberPrice: 25,
  ticketCardEnabled: true,
  status: 'published',
  accessLevel: 'public',
};

function request(body: Record<string, unknown> = {}) {
  return new Request('http://localhost/api/stripe/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      postSlug: event.id,
      customerEmail: 'guest@example.com',
      quantity: 1,
      ...body,
    }),
  });
}

function setEvent(overrides: Record<string, unknown>) {
  mocks.getEvent.mockResolvedValue({ success: true, data: { ...event, ...overrides } });
}

function signIn(profile: Record<string, unknown> | null = { status: 'active', membershipTier: 'free' }) {
  mocks.auth.mockResolvedValue({ userId: 'member-1' });
  mocks.getMember.mockResolvedValue(profile);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('STRIPE_SECRET_KEY', 'test-only-placeholder');
  mocks.auth.mockResolvedValue({ userId: null });
  mocks.currentUser.mockResolvedValue({
    primaryEmailAddress: { emailAddress: 'member@example.com' },
    firstName: 'Ada',
    lastName: 'Lovelace',
  });
  mocks.getMember.mockResolvedValue(null);
  setEvent({});
  mocks.getPost.mockResolvedValue(null);
  mocks.createSession.mockResolvedValue({ url: 'https://checkout.stripe.com/test-session' });
  mocks.upsertAttendee.mockResolvedValue(undefined);
  mocks.createTicket.mockResolvedValue(undefined);
});

afterEach(() => { vi.unstubAllEnvs(); });

describe('event checkout', () => {
  it('ignores tampered browser prices, discount flags, identity and title', async () => {
    const res = await POST(request({
      priceAmount: 0, standardAmount: 0, hasMemberDiscount: true,
      userId: 'forged-member', postId: 'forged-post', postTitle: 'Forged title',
    }));
    expect(res.status).toBe(200);
    expect(mocks.createSession).toHaveBeenCalledWith(expect.objectContaining({
      line_items: [{ price_data: {
        currency: 'gbp', unit_amount: 5000, product_data: { name: 'Ticket for: Networking Lunch' },
      }, quantity: 1 }],
      metadata: expect.objectContaining({ postId: event.id, guestEmail: 'guest@example.com' }),
    }));
    expect(mocks.createTicket).not.toHaveBeenCalled();
  });

  it('charges all guest tickets at the standard rate', async () => {
    await POST(request({ quantity: 3, priceAmount: 1, hasMemberDiscount: true }));
    expect(mocks.createSession.mock.calls[0][0].line_items).toMatchObject([
      { price_data: { unit_amount: 5000 }, quantity: 3 },
    ]);
  });

  it('applies a member rate to exactly one ticket', async () => {
    signIn();
    await POST(request({ quantity: 3 }));
    expect(mocks.createSession.mock.calls[0][0].line_items).toMatchObject([
      { price_data: { unit_amount: 2500 }, quantity: 1 },
      { price_data: { unit_amount: 5000 }, quantity: 2 },
    ]);
  });

  it.each([null, { status: 'suspended' }, { userInactive: true }, { isActive: false }])(
    'does not grant member pricing to an ineligible account: %s', async (profile) => {
      signIn(profile);
      await POST(request());
      expect(mocks.createSession.mock.calls[0][0].line_items[0].price_data.unit_amount).toBe(5000);
    },
  );

  it('does not turn paid guest tickets into free registrations', async () => {
    signIn();
    setEvent({ memberPrice: 0 });
    const res = await POST(request({ quantity: 2 }));
    expect(res.status).toBe(200);
    expect(mocks.createTicket).not.toHaveBeenCalled();
    expect(mocks.createSession.mock.calls[0][0].line_items).toMatchObject([
      { price_data: { unit_amount: 0 }, quantity: 1 },
      { price_data: { unit_amount: 5000 }, quantity: 1 },
    ]);
  });

  it('registers a genuinely free member ticket without Stripe configuration', async () => {
    signIn();
    setEvent({ memberPrice: 0 });
    vi.stubEnv('STRIPE_SECRET_KEY', '');
    expect(await (await POST(request())).json()).toEqual({ success: true, free: true });
    expect(mocks.createTicket).toHaveBeenCalledWith(expect.objectContaining({
      amountPaid: 0, ticketQuantity: 1, paymentStatus: 'paid_free',
    }));
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it('registers free public events for guests', async () => {
    setEvent({ price: 0 });
    expect(await (await POST(request({ quantity: 2 }))).json()).toEqual({ success: true, free: true });
    expect(mocks.upsertAttendee).toHaveBeenCalledWith(
      event.id, 'guest:guest%40example.com', expect.objectContaining({ quantity: 2 }),
      expect.objectContaining({ hasTicket: true }),
    );
  });

  it.each([0, -1, 1.5, 11, '2', null])('rejects invalid quantity %s', async (quantity) => {
    expect((await POST(request({ quantity }))).status).toBe(400);
    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(mocks.createTicket).not.toHaveBeenCalled();
  });

  it.each([
    { postSlug: '../anything' }, { postSlug: '' }, { customerEmail: 'invalid' },
    { guestInfo: {} }, { guestInfo: 'x'.repeat(501) },
  ])('rejects invalid purchaser/event input %s', async (body) => {
    expect((await POST(request(body))).status).toBe(400);
    expect(mocks.getEvent).not.toHaveBeenCalled();
  });

  it.each([{ ticketCardEnabled: false }, { status: 'draft' }, { status: 'archived' }])(
    'rejects events not open for booking: %s', async (overrides) => {
      setEvent(overrides);
      expect((await POST(request())).status).toBe(409);
      expect(mocks.createSession).not.toHaveBeenCalled();
    },
  );

  it('rejects an unknown event', async () => {
    mocks.getEvent.mockResolvedValue({ success: false });
    expect((await POST(request())).status).toBe(404);
  });

  it('requires stored membership for members-only events', async () => {
    setEvent({ accessLevel: 'members-only' });
    expect((await POST(request())).status).toBe(403);
    signIn(null);
    expect((await POST(request())).status).toBe(403);
    signIn();
    expect((await POST(request())).status).toBe(200);
  });

  it('reads legacy prices from server-fetched Ghost tags', async () => {
    setEvent({ price: undefined });
    mocks.getPost.mockResolvedValue({ id: 'ghost-event', tags: [{ slug: 'ticket-price-10-50' }] });
    await POST(request({ priceAmount: 0 }));
    expect(mocks.getPost).toHaveBeenCalledWith(event.id);
    expect(mocks.createSession.mock.calls[0][0].line_items[0].price_data.unit_amount).toBe(1050);
  });

  it('rejects missing authoritative pricing rather than creating a free ticket', async () => {
    setEvent({ price: undefined });
    expect((await POST(request({ priceAmount: 0 }))).status).toBe(409);
    expect(mocks.createTicket).not.toHaveBeenCalled();
  });

  it('fails closed when paid checkout is unconfigured', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', '');
    expect((await POST(request())).status).toBe(503);
    expect(mocks.createSession).not.toHaveBeenCalled();
  });
});

describe('subscription checkout', () => {
  it('requires authentication', async () => {
    expect((await POST(request({ plan: 'premium' }))).status).toBe(401);
  });

  it('uses the authenticated identity and configured Stripe price', async () => {
    signIn();
    vi.stubEnv('STRIPE_ANNUAL_PRICE_ID', 'price_test_annual');
    await POST(request({ plan: 'premium', cycle: 'annually', userId: 'forged' }));
    expect(mocks.createSession).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'subscription', customer_email: 'member@example.com',
      line_items: [{ price: 'price_test_annual', quantity: 1 }],
      metadata: { userId: 'member-1', plan: 'premium', cycle: 'annually' },
    }));
  });

  it('rejects invalid billing cycles', async () => {
    signIn();
    expect((await POST(request({ plan: 'premium', cycle: 'invalid' }))).status).toBe(400);
  });

  it('does not simulate subscription success when payments are unconfigured', async () => {
    signIn();
    vi.stubEnv('STRIPE_SECRET_KEY', '');
    expect((await POST(request({ plan: 'premium' }))).status).toBe(503);
  });
});
