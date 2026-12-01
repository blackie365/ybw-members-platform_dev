import { describe, expect, it } from 'vitest';
import { parseFlipbookManifest } from '../validation';

function edition(): any {
  return {
    version: 1, slug: 'test-issue', title: 'Test Issue', pageWidth: 600, pageHeight: 850,
    pageCount: 1, createdAt: '2026-11-27',
    pdf: '/uploads/magazine-flipbooks/test-issue/edition.pdf',
    pages: [{ index: 1, image: '/uploads/magazine-flipbooks/test-issue/page-001.webp', width: 600, height: 850 }],
  };
}

describe('local flipbook manifest validation', () => {
  it('accepts a complete page-faithful edition', () => {
    expect(parseFlipbookManifest(edition(), 'test-issue')).toEqual(edition());
  });

  it.each([
    { pageCount: 2 }, { pageWidth: 0 }, { slug: '../escape' }, { title: '' }, { pages: [] },
    { pdf: 'https://example.com/book.pdf' },
    { pdf: '/uploads/magazine-flipbooks/test-issue/../edition.pdf' },
  ])('rejects malformed or remote assets: %s', (changes) => {
    expect(parseFlipbookManifest({ ...edition(), ...changes }, 'test-issue')).toBeNull();
  });

  it('rejects a manifest belonging to a different folder', () => {
    expect(parseFlipbookManifest(edition(), 'another-issue')).toBeNull();
  });

  it.each([
    { index: 2 }, { height: -1 }, { image: 'https://example.com/page.webp' },
    { image: '/uploads/magazine-flipbooks/test-issue/%2e%2e/private.webp' },
  ])('rejects invalid page data: %s', (changes) => {
    const manifest = edition();
    manifest.pages[0] = { ...manifest.pages[0], ...changes };
    expect(parseFlipbookManifest(manifest, 'test-issue')).toBeNull();
  });

  it.each(['javascript:alert(1)', 'data:text/html,hello', '//example.com'])('rejects unsafe hotspot links: %s', (href) => {
    const manifest = edition();
    const pages = [{ ...manifest.pages[0], hotspots: [{
      id: 'ad', page: 1, x: 10, y: 10, width: 20, height: 20, href,
    }] }];
    expect(parseFlipbookManifest({ ...manifest, pages }, 'test-issue')).toBeNull();
  });

  it('accepts a sold advert and the house ad slot', () => {
    const manifest = edition();
    manifest.pages[0] = {
      ...manifest.pages[0],
      ad: { href: 'https://advertiser.co.uk', label: 'Advertiser', house: false },
    };
    const withSlot = {
      ...manifest,
      adSlot: { href: '/advertise', label: 'Advertise here' },
    };
    expect(parseFlipbookManifest(withSlot, 'test-issue')).toEqual(withSlot);
  });

  it('accepts the generic house CTA on an unsold page', () => {
    const manifest = edition();
    manifest.pages[0] = {
      ...manifest.pages[0],
      ad: { href: '/advertise', label: 'Advertise here', house: true },
    };
    expect(parseFlipbookManifest(manifest, 'test-issue')).not.toBeNull();
  });

  it.each(['javascript:alert(1)', 'data:text/html,hello', '//example.com'])(
    'rejects unsafe advert links: %s',
    (href) => {
      const manifest = edition();
      manifest.pages[0] = { ...manifest.pages[0], ad: { href, label: 'Advertiser' } };
      expect(parseFlipbookManifest(manifest, 'test-issue')).toBeNull();
    },
  );
});
