import { describe, expect, it } from 'vitest';
import { isValidFlipbookSlug, slugifyFlipbook } from '../slug';

describe('slugifyFlipbook', () => {
  it('builds a URL-safe slug from an issue label', () => {
    expect(slugifyFlipbook('December 2026–January 2027')).toBe('december-2026-january-2027');
    expect(slugifyFlipbook('  August / September 2026  ')).toBe('august-september-2026');
  });

  it('strips accents and punctuation', () => {
    expect(slugifyFlipbook('Édition Été 2026!')).toBe('edition-ete-2026');
  });

  it('caps the length at 120 characters', () => {
    expect(slugifyFlipbook('a'.repeat(200))).toHaveLength(120);
  });
});

describe('isValidFlipbookSlug', () => {
  it.each(['ybw-december-2026', 'a', 'issue-1'])('accepts %s', (slug) => {
    expect(isValidFlipbookSlug(slug)).toBe(true);
  });

  it.each(['', '-leading', 'trailing-', 'Upper', '../escape', 'has space', 'a'.repeat(121)])(
    'rejects %s',
    (slug) => {
      expect(isValidFlipbookSlug(slug)).toBe(false);
    },
  );
});
