import { deriveIssueSlug } from '@/features/magazine/domain/builder-to-reader';

/**
 * Minimal shape needed to join a reader issue to a converted flipbook. Keeping
 * it structural means the server-side `FlipbookSummary` can be passed directly
 * without the domain layer depending on the server layer.
 */
export interface FlipbookCandidate {
  slug: string;
  title: string;
  issueLabel?: string;
  publishDate?: string;
}

export interface IssueCandidate {
  id?: string | number;
  title?: string;
  slug?: string;
  ghostSyncTag?: string;
  readerEditionSlug?: string;
  publishDate?: string;
}

function monthKey(value: unknown): string {
  const date = new Date(String(value || ''));
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getUTCFullYear()}-${date.getUTCMonth()}`;
}

/**
 * Join a database issue to its converted flipbook. The slug is the strongest
 * signal; the publish month covers issues whose titles drifted between the
 * structured reader and the print export.
 */
export function findFlipbookForIssue<T extends FlipbookCandidate>(
  issue: IssueCandidate | null | undefined,
  flipbooks: T[],
): T | null {
  if (!issue || flipbooks.length === 0) return null;

  const slug = deriveIssueSlug({
    id: String(issue.id || ''),
    title: String(issue.title || ''),
    ghostSyncTag: String(issue.ghostSyncTag || ''),
    readerEditionSlug: String(issue.readerEditionSlug || ''),
    slug: String(issue.slug || ''),
  }).trim().toLowerCase();

  if (slug) {
    const bySlug = flipbooks.find((flipbook) => flipbook.slug === slug);
    if (bySlug) return bySlug;
  }

  const key = monthKey(issue.publishDate);
  if (key) {
    const byMonth = flipbooks.find((flipbook) => monthKey(flipbook.publishDate) === key);
    if (byMonth) return byMonth;
  }

  return null;
}
