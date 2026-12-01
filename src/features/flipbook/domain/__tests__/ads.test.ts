import { describe, expect, it } from 'vitest';
import { defaultAdLabel, isAllowedAdHref, parseAdLinks } from '../ads';

describe('parseAdLinks', () => {
  it('parses page links with and without labels', () => {
    const result = parseAdLinks(
      [
        '14 = https://www.hobnob.co.uk | Hobnob',
        '33=https://example.com',
        '39',
        '',
        '# comment',
      ].join('\n'),
    );

    expect(result).toEqual({
      ok: true,
      ads: {
        '14': { href: 'https://www.hobnob.co.uk', label: 'Hobnob' },
        '33': { href: 'https://example.com', label: 'example.com' },
        '39': { label: 'Advertise here' },
      },
    });
  });

  it('accepts relative, mail and phone links', () => {
    const result = parseAdLinks('2 = /advertise\n4 = mailto:ads@example.com\n6 = tel:+441234567890');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.ads['2']).toEqual({ href: '/advertise', label: 'Find out more' });
    expect(result.ads['4']).toEqual({ href: 'mailto:ads@example.com', label: 'Email us' });
    expect(result.ads['6']).toEqual({ href: 'tel:+441234567890', label: 'Call us' });
  });

  it('rejects bad input with a line number', () => {
    expect(parseAdLinks('fourteen')).toMatchObject({ ok: false });
    expect(parseAdLinks('0 = https://example.com')).toMatchObject({ ok: false });
    expect(parseAdLinks('14 = javascript:alert(1)')).toMatchObject({ ok: false });
    expect(parseAdLinks('14 = https://a.example\n14 = https://b.example')).toMatchObject({
      ok: false,
    });
  });

  it('returns an empty map for an empty field', () => {
    expect(parseAdLinks('   \n\n')).toEqual({ ok: true, ads: {} });
  });
});

describe('isAllowedAdHref', () => {
  it.each(['https://example.com', 'http://example.com/a', '/advertise', 'mailto:a@b.co', 'tel:+44123'])(
    'accepts %s',
    (href) => expect(isAllowedAdHref(href)).toBe(true),
  );

  it.each(['javascript:alert(1)', '//evil.example', '/two words', 'ftp://example.com', ''])(
    'rejects %s',
    (href) => expect(isAllowedAdHref(href)).toBe(false),
  );
});

describe('defaultAdLabel', () => {
  it('uses the hostname without www', () => {
    expect(defaultAdLabel('https://www.hobnob.co.uk/offer')).toBe('hobnob.co.uk');
  });
});
