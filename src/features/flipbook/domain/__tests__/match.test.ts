import { describe, expect, it } from 'vitest';
import { findFlipbookForIssue } from '../match';

const flipbooks = [
  { slug: 'ybw-august-september-2026', title: 'Yorkshire BusinessWoman', issueLabel: 'August–September 2026', publishDate: '2026-08-01' },
  { slug: 'ybw-june-2026', title: 'Yorkshire BusinessWoman', issueLabel: 'June 2026', publishDate: '2026-06-01' },
];

describe('findFlipbookForIssue', () => {
  it('matches by slug when the issue slug is stable', () => {
    const issue = { id: '1', title: 'Yorkshire BusinessWoman', slug: 'ybw-june-2026', publishDate: '2026-01-01' };
    expect(findFlipbookForIssue(issue, flipbooks)?.slug).toBe('ybw-june-2026');
  });

  it('matches by publish month when the titles drifted', () => {
    const issue = { id: '2', title: 'ybw_October_2026', publishDate: '2026-08-15' };
    expect(findFlipbookForIssue(issue, flipbooks)?.slug).toBe('ybw-august-september-2026');
  });

  it('returns null when nothing matches', () => {
    const issue = { id: '3', title: 'Something else', publishDate: '2025-01-01' };
    expect(findFlipbookForIssue(issue, flipbooks)).toBeNull();
  });

  it('handles a missing issue or empty catalogue', () => {
    expect(findFlipbookForIssue(null, flipbooks)).toBeNull();
    expect(findFlipbookForIssue({ id: '4', publishDate: '2026-06-01' }, [])).toBeNull();
  });
});
