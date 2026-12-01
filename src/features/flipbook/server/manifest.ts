import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { FlipbookAdSlot, FlipbookManifest } from '../domain/types';
import { parseFlipbookManifest } from '../domain/validation';

/**
 * Flipbooks live on disk, not in Postgres. Each edition is a folder:
 *
 *   uploads/magazine-flipbooks/<slug>/
 *     manifest.json
 *     edition.pdf
 *     page-001.webp ...
 *
 * `public/uploads/...` is used in development and on hosts where Next serves
 * the public folder; `STORAGE_VPS_ROOT` (default `.uploads`) is used on the VPS
 * where nginx maps `/uploads` straight at the disk. Both expose the same public
 * `/uploads/magazine-flipbooks/<slug>/...` URL, so the manifest is portable.
 */

const FLIPBOOK_FOLDER = 'magazine-flipbooks';
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,120}$/;

function candidateRoots(): string[] {
  const roots = [
    process.env.FLIPBOOK_ROOT?.trim(),
    path.join(process.cwd(), 'public', 'uploads', FLIPBOOK_FOLDER),
    path.join(
      process.env.STORAGE_VPS_ROOT?.trim() || path.join(process.cwd(), '.uploads'),
      FLIPBOOK_FOLDER,
    ),
  ].filter(Boolean) as string[];

  return Array.from(new Set(roots));
}

export function isSafeFlipbookSlug(slug: string): boolean {
  return SLUG_PATTERN.test(slug);
}

async function readManifestFile(dir: string): Promise<FlipbookManifest | null> {
  try {
    const raw = await readFile(path.join(dir, 'manifest.json'), 'utf8');
    return parseFlipbookManifest(JSON.parse(raw), path.basename(dir));
  } catch {
    return null;
  }
}

export async function getFlipbookManifest(slug: string): Promise<FlipbookManifest | null> {
  if (!isSafeFlipbookSlug(slug)) return null;

  for (const root of candidateRoots()) {
    const manifest = await readManifestFile(path.join(root, slug));
    if (manifest) return manifest;
  }
  return null;
}

export interface FlipbookSummary {
  slug: string;
  title: string;
  subtitle?: string;
  issueLabel?: string;
  publishDate?: string;
  coverImage?: string;
  pageCount: number;
  adSlot?: FlipbookAdSlot;
}

export async function listFlipbooks(): Promise<FlipbookSummary[]> {
  const seen = new Set<string>();
  const summaries: FlipbookSummary[] = [];

  for (const root of candidateRoots()) {
    let entries: string[] = [];
    try {
      entries = await readdir(root);
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (seen.has(entry) || !isSafeFlipbookSlug(entry)) continue;
      const dir = path.join(root, entry);
      const info = await stat(dir).catch(() => null);
      if (!info?.isDirectory()) continue;

      const manifest = await readManifestFile(dir);
      if (!manifest) continue;

      seen.add(entry);
      summaries.push({
        slug: manifest.slug || entry,
        title: manifest.title,
        subtitle: manifest.subtitle,
        issueLabel: manifest.issueLabel,
        publishDate: manifest.publishDate,
        coverImage: manifest.pages[0]?.thumb ?? manifest.pages[0]?.image,
        pageCount: manifest.pageCount || manifest.pages.length,
        adSlot: manifest.adSlot,
      });
    }
  }

  return summaries.sort((a, b) => {
    const aDate = a.publishDate ? Date.parse(a.publishDate) : 0;
    const bDate = b.publishDate ? Date.parse(b.publishDate) : 0;
    if (aDate !== bDate) return bDate - aDate;
    return a.title.localeCompare(b.title);
  });
}
