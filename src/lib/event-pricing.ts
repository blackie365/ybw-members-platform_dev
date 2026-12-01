import type { Event } from '@/lib/events';

type PriceTag = { slug?: string | null; name?: string | null };

export interface EventPrice {
  amount: number;
  standardAmount: number;
  display: string;
  isFree: boolean;
  hasMemberDiscount: boolean;
  source: 'metadata' | 'tag';
}

/** Event member rates currently include free registered members, not just paid tiers. */
export function isEventMember(profile: Record<string, unknown> | null | undefined): boolean {
  return Boolean(
    profile &&
    profile.userInactive !== true &&
    profile.isActive !== false &&
    !['suspended', 'inactive', 'pending'].includes(String(profile.status || '').toLowerCase()),
  );
}

function toMinorUnits(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  const amount = Math.round(value * 100);
  if (!Number.isSafeInteger(amount) || Math.abs(value * 100 - amount) > 0.000001) return null;
  return amount;
}

function tagPrice(tags: PriceTag[], prefix: 'ticket' | 'member'): number | null {
  for (const tag of tags) {
    const slug = tag.slug?.match(new RegExp(`^${prefix}-price-(free|\\d+(?:[.-]\\d{1,2})?)$`, 'i'));
    const name = tag.name?.match(new RegExp(`^${prefix}\\s+price\\s+£?(free|\\d+(?:\\.\\d{1,2})?)$`, 'i'));
    const raw = slug?.[1] || name?.[1];
    if (raw) return raw.toLowerCase() === 'free' ? 0 : toMinorUnits(Number(raw.replace('-', '.')));
  }
  return null;
}

/** No default price: missing or invalid authoritative pricing must never become a free ticket. */
export function resolveEventPrice(
  metadata: Pick<Partial<Event>, 'price' | 'memberPrice'> | null | undefined,
  tags: PriceTag[] = [],
  eligibleMember = false,
): EventPrice | null {
  const fromMetadata = metadata?.price !== undefined;
  const standardAmount = fromMetadata ? toMinorUnits(metadata.price) : tagPrice(tags, 'ticket');
  if (standardAmount === null) return null;

  const memberAmount = metadata?.memberPrice !== undefined
    ? toMinorUnits(metadata.memberPrice)
    : fromMetadata ? null : tagPrice(tags, 'member');
  const hasMemberDiscount = eligibleMember && memberAmount !== null && memberAmount < standardAmount;
  const amount = hasMemberDiscount ? memberAmount : standardAmount;

  return {
    amount,
    standardAmount,
    display: amount === 0 ? 'Free' : new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency: 'GBP',
      maximumFractionDigits: 2,
    }).format(amount / 100),
    isFree: amount === 0,
    hasMemberDiscount,
    source: fromMetadata ? 'metadata' : 'tag',
  };
}
