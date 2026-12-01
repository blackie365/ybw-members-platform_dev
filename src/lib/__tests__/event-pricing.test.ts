import { describe, expect, it } from 'vitest';
import { isEventMember, resolveEventPrice } from '../event-pricing';

describe('resolveEventPrice', () => {
  it('uses metadata in preference to Ghost tags', () => {
    expect(resolveEventPrice({ price: 25.5 }, [{ slug: 'ticket-price-free' }])?.amount).toBe(2550);
  });

  it('gives guests the standard rate, even with member pricing', () => {
    expect(resolveEventPrice({ price: 50, memberPrice: 0 }, [], false)).toMatchObject({
      amount: 5000, standardAmount: 5000, hasMemberDiscount: false, isFree: false,
    });
  });

  it('preserves a zero member rate without losing the paid guest rate', () => {
    expect(resolveEventPrice({ price: 50, memberPrice: 0 }, [], true)).toMatchObject({
      amount: 0, standardAmount: 5000, hasMemberDiscount: true, isFree: true,
    });
  });

  it.each([-1, NaN, Infinity, 1.001, Number.MAX_SAFE_INTEGER])('rejects invalid metadata price %s', (price) => {
    expect(resolveEventPrice({ price }, [{ slug: 'ticket-price-free' }])).toBeNull();
  });

  it('does not invent a price when it is missing or a tag is malformed', () => {
    expect(resolveEventPrice({})).toBeNull();
    expect(resolveEventPrice({}, [{ slug: 'ticket-price-garbage' }])).toBeNull();
    expect(resolveEventPrice({}, [{ slug: 'ticket-price-20-invalid' }])).toBeNull();
  });

  it.each([
    ['ticket-price-10-50', 1050],
    ['ticket-price-10.50', 1050],
    ['ticket-price-free', 0],
    ['ticket-price-25', 2500],
  ])('resolves legacy tag %s', (slug, amount) => {
    expect(resolveEventPrice({}, [{ slug }])?.amount).toBe(amount);
  });

  it('reads legacy tag names and member prices', () => {
    expect(resolveEventPrice({}, [{ name: 'Ticket Price £25.50' }, { slug: 'member-price-free' }], true)).toMatchObject({
      amount: 0, standardAmount: 2550, hasMemberDiscount: true,
    });
  });

  it('does not mix old member tags with an explicit metadata price', () => {
    expect(resolveEventPrice({ price: 50 }, [{ slug: 'member-price-free' }], true)?.amount).toBe(5000);
  });
});

describe('event member eligibility', () => {
  it('includes active free members', () => {
    expect(isEventMember({ status: 'active', membershipTier: 'free' })).toBe(true);
  });

  it.each([null, undefined, { isActive: false }, { userInactive: true }, { status: 'suspended' }, { status: 'pending' }])(
    'rejects missing or inactive profiles: %s', (profile) => {
      expect(isEventMember(profile)).toBe(false);
    },
  );
});
