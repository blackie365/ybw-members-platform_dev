import { z } from 'zod';
import type { FlipbookManifest } from './types';

const positiveInteger = z.number().int().positive();
const percent = z.number().min(0).max(100);

/** Absolute web/mail/tel links, or a site-relative path. */
const linkHref = z.string().refine((href) =>
  /^https?:\/\/[^\s]+$/i.test(href) ||
  /^(mailto:|tel:)[^\s]+$/i.test(href) ||
  /^\/(?!\/)[^\s\\]*$/.test(href),
);

const hotspot = z.object({
  id: z.string().min(1),
  page: positiveInteger,
  x: percent,
  y: percent,
  width: percent,
  height: percent,
  href: linkHref,
  label: z.string().optional(),
});

const ad = z.object({
  href: linkHref,
  label: z.string().trim().min(1).max(120),
  house: z.boolean().optional(),
});

const adSlot = z.object({
  href: linkHref,
  label: z.string().trim().min(1).max(120),
  text: z.string().trim().max(200).optional(),
});

const manifestSchema = z.object({
  version: z.literal(1),
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,120}$/),
  title: z.string().trim().min(1),
  subtitle: z.string().optional(),
  issueLabel: z.string().optional(),
  publishDate: z.string().refine((value) => Number.isFinite(Date.parse(value))).optional(),
  pdf: z.string().optional(),
  printPdf: z.string().optional(),
  pageWidth: positiveInteger,
  pageHeight: positiveInteger,
  pageCount: positiveInteger,
  pages: z.array(z.object({
    index: positiveInteger,
    image: z.string(),
    thumb: z.string().optional(),
    width: positiveInteger,
    height: positiveInteger,
    text: z.string().optional(),
    hotspots: z.array(hotspot).optional(),
    ad: ad.optional(),
  })).min(1),
  adSlot: adSlot.optional(),
  createdAt: z.string(),
});

/** Only local edition assets are allowed; never fetch a remote image or PDF. */
export function parseFlipbookManifest(value: unknown, expectedSlug: string): FlipbookManifest | null {
  const result = manifestSchema.safeParse(value);
  if (!result.success) return null;
  const manifest = result.data;
  if (manifest.slug !== expectedSlug || manifest.pages.length !== manifest.pageCount) return null;
  const base = `/uploads/magazine-flipbooks/${manifest.slug}/`;
  const localAsset = (url: string, extension: RegExp) =>
    url.startsWith(base) && /^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(url.slice(base.length)) && extension.test(url);
  if (manifest.pdf && !localAsset(manifest.pdf, /\.pdf$/i)) return null;
  if (manifest.printPdf && !localAsset(manifest.printPdf, /\.pdf$/i)) return null;
  for (const [index, page] of manifest.pages.entries()) {
    if (page.index !== index + 1 || !localAsset(page.image, /\.(webp|png|jpe?g)$/i)) return null;
    if (page.thumb && !localAsset(page.thumb, /\.(webp|png|jpe?g)$/i)) return null;
    if (page.hotspots?.some((link) =>
      link.page !== page.index || link.x + link.width > 100 || link.y + link.height > 100,
    )) return null;
  }
  return manifest;
}
