/**
 * Page-faithful flipbook model.
 *
 * A flipbook is deliberately "dumb": it stores one rendered image per printed
 * page plus optional text and hotspots. That keeps the exact print layout —
 * nothing is re-flowed or re-templated — while still allowing search, deep
 * links and advertiser click tracking.
 */

export interface FlipbookHotspot {
  id: string;
  /** 1-based page number the hotspot sits on. */
  page: number;
  /** Percentages of the page box (0–100), measured from the top-left. */
  x: number;
  y: number;
  width: number;
  height: number;
  href: string;
  label?: string;
}

/**
 * A full-page advert. `href` is the advertiser's destination; when an edition
 * has unsold space the pipeline writes a house advert pointing at /advertise,
 * so the page still has a click-through (the generic CTA).
 */
export interface FlipbookAd {
  href: string;
  label: string;
  /** True for the house "advertise with us" CTA rather than a sold advert. */
  house?: boolean;
}

export interface FlipbookPage {
  /** 1-based page number. */
  index: number;
  /** Public URL of the rendered page image. */
  image: string;
  /** Public URL of a small preview, used by the page grid. */
  thumb?: string;
  width: number;
  height: number;
  /** Extracted text layer, used for search and SEO. */
  text?: string;
  hotspots?: FlipbookHotspot[];
  /** Marks the page as a full-page advert with a visible click-through badge. */
  ad?: FlipbookAd;
}

/**
 * The viewer-chrome ad slot. It gives the digital edition sellable inventory
 * that is independent of the printed ad pages, with a generic house CTA until
 * a sponsor is booked.
 */
export interface FlipbookAdSlot {
  href: string;
  label: string;
  text?: string;
}

export interface FlipbookManifest {
  version: 1;
  slug: string;
  title: string;
  subtitle?: string;
  issueLabel?: string;
  publishDate?: string;
  /** Public URL of the lightweight, screen-optimised PDF. */
  pdf?: string;
  /** Public URL of the archived print master (CMYK, with bleed). */
  printPdf?: string;
  pageWidth: number;
  pageHeight: number;
  pageCount: number;
  pages: FlipbookPage[];
  /** Optional viewer-chrome advertising slot with a house CTA by default. */
  adSlot?: FlipbookAdSlot;
  createdAt: string;
}

export function flipbookAspectRatio(manifest: Pick<FlipbookManifest, 'pageWidth' | 'pageHeight'>): number {
  if (!manifest.pageWidth || !manifest.pageHeight) return 210 / 297;
  return manifest.pageWidth / manifest.pageHeight;
}
