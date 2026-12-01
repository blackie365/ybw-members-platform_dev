#!/usr/bin/env tsx
/**
 * pdf-to-flipbook — turn a print/screen PDF into a page-faithful flipbook.
 *
 * Usage:
 *   pnpm magazine:pdf-to-flipbook <pdf> --title="Autumn 2026" [options]
 *
 * Options:
 *   --slug=<slug>        URL slug (default: derived from the title)
 *   --title=<title>      Edition title
 *   --subtitle=<text>    Optional strapline
 *   --label=<text>       e.g. "October 2026"
 *   --date=<iso>         Publish date (default: PDF mtime)
 *   --dpi=<n>            Rasterisation DPI (default 150)
 *   --width=<px>         Max page image width (default 1600)
 *   --quality=<1-100>    WebP quality (default 82)
 *   --out=<dir>          Output root (default public/uploads/magazine-flipbooks)
 *   --no-text            Skip the text layer extraction
 *   --no-links           Do not auto-link printed URLs and email addresses
 *   --no-trim            Keep the full MediaBox instead of cropping to TrimBox
 *   --no-ad-slot         Omit the viewer advertising slot
 *   --ad-href=<url>      House CTA destination (default /advertise)
 *   --ad-label=<text>    House CTA label (default "Advertise here")
 *   --no-web-pdf         Skip the lightweight screen PDF
 *   --web-width=<px>     Screen PDF page width (default 1000)
 *   --web-quality=<n>    Screen PDF JPEG quality (default 70)
 *
 * Outputs, per issue:
 *   edition.pdf      the original print master, archived for download/reprint
 *   edition-web.pdf  a lightweight sRGB replica used by the download button
 *
 * Requires poppler (`pdftoppm`, `pdftotext`, `pdfinfo`) on PATH.
 */

import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readdir, copyFile, readFile, writeFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import type { FlipbookHotspot, FlipbookManifest, FlipbookPage } from '../../src/features/flipbook/domain/types';

interface Options {
  pdf: string;
  slug?: string;
  title?: string;
  subtitle?: string;
  label?: string;
  date?: string;
  dpi: number;
  width: number;
  quality: number;
  out: string;
  text: boolean;
  links: boolean;
  trim: boolean;
  adSlot: boolean;
  adHref: string;
  adLabel: string;
  webPdf: boolean;
  webWidth: number;
  webQuality: number;
}

interface PdfBox {
  left: number;
  bottom: number;
  right: number;
  top: number;
}

function fail(message: string): never {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
}

function parseArgs(argv: string[]): Options {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();

  for (const arg of argv) {
    if (arg.startsWith('--')) {
      const [key, ...rest] = arg.slice(2).split('=');
      flags.set(key, rest.length ? rest.join('=') : true);
    } else {
      positional.push(arg);
    }
  }

  const pdf = positional[0];
  if (!pdf) fail('No PDF supplied.\n  pnpm magazine:pdf-to-flipbook <pdf> --title="Autumn 2026"');

  const stringFlag = (key: string): string | undefined => {
    const value = flags.get(key);
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  };
  const numberFlag = (key: string, fallback: number): number => {
    const value = Number(stringFlag(key));
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };

  return {
    pdf: path.resolve(pdf),
    slug: stringFlag('slug'),
    title: stringFlag('title'),
    subtitle: stringFlag('subtitle'),
    label: stringFlag('label'),
    date: stringFlag('date'),
    dpi: numberFlag('dpi', 150),
    width: numberFlag('width', 1600),
    quality: Math.min(100, Math.max(1, numberFlag('quality', 82))),
    out: path.resolve(
      stringFlag('out') ||
        (process.env.STORAGE_VPS_ROOT?.trim()
          ? path.join(process.env.STORAGE_VPS_ROOT.trim(), 'magazine-flipbooks')
          : path.join(process.cwd(), 'public', 'uploads', 'magazine-flipbooks')),
    ),
    text: flags.get('no-text') !== true,
    links: flags.get('no-links') !== true,
    trim: flags.get('no-trim') !== true,
    adSlot: flags.get('no-ad-slot') !== true,
    adHref: stringFlag('ad-href') || '/advertise',
    adLabel: stringFlag('ad-label') || 'Advertise here',
    webPdf: flags.get('no-web-pdf') !== true,
    webWidth: numberFlag('web-width', 1000),
    webQuality: Math.min(100, Math.max(1, numberFlag('web-quality', 70))),
  };
}

function parseBox(output: string, name: string): PdfBox | null {
  const match = output.match(
    new RegExp(`^${name}:\\s+([\\d.-]+)\\s+([\\d.-]+)\\s+([\\d.-]+)\\s+([\\d.-]+)`, 'm'),
  );
  if (!match) return null;
  return {
    left: Number(match[1]),
    bottom: Number(match[2]),
    right: Number(match[3]),
    top: Number(match[4]),
  };
}

function pdfInfo(pdf: string): {
  pages: number;
  widthPt: number;
  heightPt: number;
  trimWidthPt: number;
  trimHeightPt: number;
  bleed: { left: number; top: number; right: number; bottom: number } | null;
} {
  let output = '';
  try {
    output = execFileSync('pdfinfo', ['-box', pdf], { encoding: 'utf8' });
  } catch {
    fail('`pdfinfo` could not read the PDF. Is poppler installed and the file valid?');
  }

  const pagesMatch = output.match(/^Pages:\s+(\d+)/m);
  const sizeMatch = output.match(/^Page size:\s+([\d.]+)\s+x\s+([\d.]+)\s+pts/m);
  if (!pagesMatch) fail('Could not determine the PDF page count.');

  const media = parseBox(output, 'MediaBox');
  const trim = parseBox(output, 'TrimBox');
  const bleed =
    media && trim
      ? {
          left: Math.max(0, trim.left - media.left),
          top: Math.max(0, media.top - trim.top),
          right: Math.max(0, media.right - trim.right),
          bottom: Math.max(0, trim.bottom - media.bottom),
        }
      : null;

  const hasBleed = bleed && Math.max(bleed.left, bleed.top, bleed.right, bleed.bottom) > 0.01;

  const widthPt = sizeMatch ? Number(sizeMatch[1]) : 595.276;
  const heightPt = sizeMatch ? Number(sizeMatch[2]) : 841.89;

  return {
    pages: Number(pagesMatch[1]),
    widthPt,
    heightPt,
    trimWidthPt: hasBleed ? widthPt - bleed.left - bleed.right : widthPt,
    trimHeightPt: hasBleed ? heightPt - bleed.top - bleed.bottom : heightPt,
    bleed: hasBleed ? bleed : null,
  };
}

function pageText(pdf: string, page: number): string {
  try {
    return execFileSync('pdftotext', ['-f', String(page), '-l', String(page), '-layout', pdf, '-'], {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
    })
      .replace(/\f/g, '')
      .replace(/[ \t]+\n/g, '\n')
      .trim();
  } catch {
    return '';
  }
}

interface LinkBox {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ManualHotspot {
  x: number;
  y: number;
  width: number;
  height: number;
  href: string;
  label?: string;
}

/** UK-heavy TLD list: keeps "No.1" and "e.g." from being mistaken for links. */
const LINK_TLDS = [
  'co\\.uk', 'org\\.uk', 'ac\\.uk', 'gov\\.uk', 'ltd\\.uk', 'me\\.uk', 'uk',
  'com', 'net', 'org', 'io', 'biz', 'info', 'co', 'tv', 'me', 'eu', 'shop',
  'store', 'studio', 'agency', 'design', 'media', 'group', 'life', 'club',
  'events', 'hotels', 'travel', 'solutions', 'consulting', 'legal',
  'photography', 'fitness', 'health', 'care', 'academy', 'foundation',
  'charity', 'music', 'productions', 'theatre', 'gallery', 'salon', 'clinic',
  'dental', 'property', 'estate', 'finance', 'capital', 'partners',
  'associates', 'accounting', 'holidays', 'weddings', 'beauty',
];

const EMAIL_PATTERN = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const DOMAIN_PATTERN = new RegExp(
  `^(?:https?:\\/\\/)?(?:www\\.)?[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.(?:${LINK_TLDS.join('|')})(?:\\/[^\\s]*)?$`,
  'i',
);

function cleanToken(raw: string): string {
  return raw
    .replace(/^[([{"'-]+/, '')
    .replace(/[)\]}"'.,;:!?]+$/, '')
    .replace(/^[-.]+/, '')
    .replace(/\/+$/, '');
}

/**
 * A printed "co.uk" (often part of a broken URL across a line) is not a
 * destination on its own. The regex alone would read it as the host "co".
 */
const BARE_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'ltd.uk', 'me.uk', 'nhs.uk',
  'com', 'net', 'org', 'io', 'uk', 'co',
]);

function toHref(raw: string): string | null {
  const token = cleanToken(raw);
  if (!token) return null;
  if (EMAIL_PATTERN.test(token)) return `mailto:${token.toLowerCase()}`;
  if (BARE_SUFFIXES.has(token.toLowerCase())) return null;
  if (!DOMAIN_PATTERN.test(token)) return null;
  if (/^https?:\/\//i.test(token)) return token;
  return `https://${token.toLowerCase()}`;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Printed web and email addresses with the coordinates of the text that set
 * them. Print PDFs carry no link annotations, so this is the only way to make
 * an edition's links live without hand-drawing every box.
 */
function extractLinkBoxes(pdf: string): LinkBox[][] {
  let output = '';
  try {
    output = execFileSync('pdftotext', ['-bbox', pdf, '-'], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return [];
  }

  const wordPattern =
    /<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([^<]*)<\/word>/g;

  return output
    .split(/<page\s/)
    .slice(1)
    .map((page) => {
      const boxes: LinkBox[] = [];
      let match: RegExpExecArray | null;
      wordPattern.lastIndex = 0;
      while ((match = wordPattern.exec(page))) {
        const text = decodeEntities(match[5]).trim();
        if (!toHref(text)) continue;
        const x = Number(match[1]);
        const y = Number(match[2]);
        const width = Number(match[3]) - x;
        const height = Number(match[4]) - y;
        if (!Number.isFinite(x) || !Number.isFinite(y) || width <= 0 || height <= 0) continue;
        boxes.push({ text, x, y, width, height });
      }
      return boxes;
    });
}

/** Convert PDF points to page percentages, dropping everything cut off by the trim. */
function linkHotspots(
  boxes: LinkBox[],
  page: number,
  geometry: { bleed: { left: number; top: number } | null; trimWidthPt: number; trimHeightPt: number },
): FlipbookHotspot[] {
  const left = geometry.bleed?.left ?? 0;
  const top = geometry.bleed?.top ?? 0;
  const pad = 0.45;
  const seen = new Set<string>();
  const hotspots: FlipbookHotspot[] = [];

  for (const box of boxes) {
    const href = toHref(box.text);
    if (!href) continue;

    let x = ((box.x - left) / geometry.trimWidthPt) * 100 - pad;
    let y = ((box.y - top) / geometry.trimHeightPt) * 100 - pad;
    let width = (box.width / geometry.trimWidthPt) * 100 + pad * 2;
    let height = (box.height / geometry.trimHeightPt) * 100 + pad * 2;

    if (x < 0) {
      width += x;
      x = 0;
    }
    if (y < 0) {
      height += y;
      y = 0;
    }
    width = Math.min(width, 100 - x);
    height = Math.min(height, 100 - y);
    if (width <= 0 || height <= 0) continue;

    const key = `${href}@${x.toFixed(1)}:${y.toFixed(1)}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const round = (value: number) => Math.round(value * 100) / 100;
    hotspots.push({
      id: `auto-${page}-${hotspots.length + 1}`,
      page,
      x: round(x),
      y: round(y),
      width: round(width),
      height: round(height),
      href,
      label: cleanToken(box.text),
    });
  }

  return hotspots;
}

/** Hand-drawn boxes: `<issue folder>/hotspots.json`, keyed by page number. */
async function readManualHotspots(dir: string): Promise<Map<number, ManualHotspot[]>> {
  const raw = await readFile(path.join(dir, 'hotspots.json'), 'utf8').catch(() => null);
  if (!raw) return new Map();

  try {
    const parsed = JSON.parse(raw) as Record<string, ManualHotspot[]>;
    const byPage = new Map<number, ManualHotspot[]>();
    for (const [key, list] of Object.entries(parsed)) {
      const page = Number(key);
      if (!Number.isInteger(page) || page < 1 || !Array.isArray(list)) continue;
      byPage.set(
        page,
        list.filter((item) => item && typeof item.href === 'string' && item.href.trim()),
      );
    }
    return byPage;
  } catch {
    console.warn('  ! hotspots.json is not valid JSON — ignoring it');
    return new Map();
  }
}

interface AdEntry {
  href?: string;
  label?: string;
}

/**
 * Full-page adverts: `<issue folder>/ads.json`, keyed by page number.
 *
 *   { "3": { "href": "https://advertiser.co.uk", "label": "Advertiser" },
 *     "7": { "label": "Advertise here" } }
 *
 * A page with no `href` gets the generic house CTA, so unsold ad space still
 * has a click-through instead of a dead page.
 */
async function readAds(dir: string): Promise<Map<number, AdEntry>> {
  const raw = await readFile(path.join(dir, 'ads.json'), 'utf8').catch(() => null);
  if (!raw) return new Map();

  try {
    const parsed = JSON.parse(raw) as Record<string, AdEntry>;
    const byPage = new Map<number, AdEntry>();
    for (const [key, entry] of Object.entries(parsed)) {
      const page = Number(key);
      if (!Number.isInteger(page) || page < 1 || !entry || typeof entry !== 'object') continue;
      const href = typeof entry.href === 'string' && entry.href.trim() ? entry.href.trim() : undefined;
      const label = typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : undefined;
      if (!href && !label) continue;
      byPage.set(page, { href, label });
    }
    return byPage;
  } catch {
    console.warn('  ! ads.json is not valid JSON — ignoring it');
    return new Map();
  }
}

function isAllowedHref(href: string): boolean {
  return /^https?:\/\/[^\s]+$/i.test(href) ||
    /^(mailto:|tel:)[^\s]+$/i.test(href) ||
    /^\/(?!\/)[^\s\\]*$/.test(href);
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));

  const fileStat = await stat(opts.pdf).catch(() => null);
  if (!fileStat?.isFile()) fail(`PDF not found: ${opts.pdf}`);

  const pdf = pdfInfo(opts.pdf);
  const { pages: pageCount, bleed } = pdf;
  if (pageCount < 1) fail('PDF contains no pages.');

  const baseTitle = opts.title || path.basename(opts.pdf, path.extname(opts.pdf));
  const slug = opts.slug ? slugify(opts.slug) : slugify(baseTitle);
  if (!slug) fail('Could not derive a slug; pass --slug=<slug>.');

  const outDir = path.join(opts.out, slug);
  await mkdir(outDir, { recursive: true });

  const tmp = await mkdtemp(path.join(tmpdir(), 'ybw-flipbook-'));
  console.log(`\n▸ ${baseTitle}`);
  console.log(`  ${pageCount} pages · ${opts.dpi}dpi · ${opts.width}px · q${opts.quality}`);
  if (opts.trim && bleed) {
    console.log(
      `  trimming bleed: ${bleed.left}pt left · ${bleed.top}pt top · ${bleed.right}pt right · ${bleed.bottom}pt bottom`,
    );
  }
  console.log(`  → ${outDir}\n`);

  try {
    console.log('  Rasterising pages…');
    execFileSync(
      'pdftoppm',
      ['-r', String(opts.dpi), '-png', opts.pdf, path.join(tmp, 'page')],
      { stdio: 'ignore' },
    );

    const rendered = (await readdir(tmp))
      .filter((name) => name.endsWith('.png'))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    if (rendered.length !== pageCount) {
      console.warn(`  ! Rendered ${rendered.length} of ${pageCount} pages.`);
    }

    // Print PDFs carry no link annotations, so printed URLs/emails are picked
    // up from the text layer; hand-drawn boxes live in hotspots.json.
    const linkBoxes = opts.links ? extractLinkBoxes(opts.pdf) : [];
    const manualHotspots = await readManualHotspots(outDir);
    const adPages = await readAds(outDir);
    let linkCount = 0;

    // All pages share the same trim box, so measure it once and reuse.
    let trimPx: { left: number; top: number; width: number; height: number } | null = null;
    if (opts.trim && bleed) {
      const meta = await sharp(path.join(tmp, rendered[0])).metadata();
      const px = opts.dpi / 72;
      const left = Math.round(bleed.left * px);
      const top = Math.round(bleed.top * px);
      const width = (meta.width ?? 0) - left - Math.round(bleed.right * px);
      const height = (meta.height ?? 0) - top - Math.round(bleed.bottom * px);
      if (width > 0 && height > 0) trimPx = { left, top, width, height };
    }

    const pages: FlipbookPage[] = [];
    const webJpegs: string[] = [];
    let pageWidth = 0;
    let pageHeight = 0;

    for (let i = 0; i < rendered.length; i += 1) {
      const pageNumber = i + 1;
      const fileName = `page-${String(pageNumber).padStart(3, '0')}.webp`;
      const filePath = path.join(outDir, fileName);
      const source = path.join(tmp, rendered[i]);

      const makePipeline = () => {
        let pipeline = sharp(source);
        if (trimPx) pipeline = pipeline.extract(trimPx);
        return pipeline;
      };

      const result = await makePipeline()
        .resize({ width: opts.width, withoutEnlargement: true })
        .webp({ quality: opts.quality, effort: 5 })
        .toFile(filePath);

      const thumbName = `thumb-${String(pageNumber).padStart(3, '0')}.webp`;
      await makePipeline()
        .resize({ width: 480, withoutEnlargement: true })
        .webp({ quality: 70, effort: 4 })
        .toFile(path.join(outDir, thumbName));

      if (opts.webPdf) {
        const jpegPath = path.join(tmp, `web-${String(pageNumber).padStart(3, '0')}.jpg`);
        await makePipeline()
          .resize({ width: opts.webWidth, withoutEnlargement: true })
          .jpeg({ quality: opts.webQuality, mozjpeg: true })
          .toFile(jpegPath);
        webJpegs.push(jpegPath);
      }

      const hotspots: FlipbookHotspot[] = [
        ...(opts.links ? linkHotspots(linkBoxes[pageNumber - 1] ?? [], pageNumber, pdf) : []),
        ...(manualHotspots.get(pageNumber) ?? []).map((hotspot, index) => ({
          id: `manual-${pageNumber}-${index + 1}`,
          page: pageNumber,
          ...hotspot,
        })),
      ];
      linkCount += hotspots.length;

      const configuredAd = adPages.get(pageNumber);
      const configuredHref = configuredAd?.href && isAllowedHref(configuredAd.href)
        ? configuredAd.href
        : null;
      const ad = configuredAd
        ? {
            href: configuredHref ?? opts.adHref,
            label: configuredAd.label || opts.adLabel,
            house: !configuredHref,
          }
        : null;

      if (!pageWidth) {
        pageWidth = result.width;
        pageHeight = result.height;
      }

      pages.push({
        index: pageNumber,
        image: `/uploads/magazine-flipbooks/${slug}/${fileName}`,
        thumb: `/uploads/magazine-flipbooks/${slug}/${thumbName}`,
        width: result.width,
        height: result.height,
        ...(opts.text ? { text: pageText(opts.pdf, pageNumber) } : {}),
        ...(hotspots.length ? { hotspots } : {}),
        ...(ad ? { ad } : {}),
      });

      if (pageNumber % 10 === 0 || pageNumber === rendered.length) {
        process.stdout.write(`  ${pageNumber}/${rendered.length}\r`);
      }
    }

    console.log('\n  Archiving the print master…');
    const printPdfUrl = `/uploads/magazine-flipbooks/${slug}/edition.pdf`;
    await copyFile(opts.pdf, path.join(outDir, 'edition.pdf'));

    let webPdfUrl: string | null = null;
    if (opts.webPdf) {
      console.log('  Building the screen PDF…');
      const { PDFDocument } = await import('pdf-lib');
      const doc = await PDFDocument.create();

      for (const jpegPath of webJpegs) {
        const bytes = await readFile(jpegPath);
        const image = await doc.embedJpg(bytes);
        const page = doc.addPage([pdf.trimWidthPt, pdf.trimHeightPt]);
        page.drawImage(image, {
          x: 0,
          y: 0,
          width: pdf.trimWidthPt,
          height: pdf.trimHeightPt,
        });
      }

      doc.setTitle(baseTitle);
      doc.setAuthor('Yorkshire BusinessWoman');
      doc.setCreator('Yorkshire BusinessWoman flipbook pipeline');
      doc.setProducer('pdf-lib');

      await writeFile(path.join(outDir, 'edition-web.pdf'), await doc.save());
      webPdfUrl = `/uploads/magazine-flipbooks/${slug}/edition-web.pdf`;
    }

    const manifest: FlipbookManifest = {
      version: 1,
      slug,
      title: baseTitle,
      ...(opts.subtitle ? { subtitle: opts.subtitle } : {}),
      ...(opts.label ? { issueLabel: opts.label } : {}),
      publishDate: opts.date || fileStat.mtime.toISOString(),
      pdf: webPdfUrl ?? printPdfUrl,
      printPdf: printPdfUrl,
      pageWidth,
      pageHeight,
      pageCount: pages.length,
      pages,
      ...(opts.adSlot && isAllowedHref(opts.adHref)
        ? { adSlot: { href: opts.adHref, label: opts.adLabel } }
        : {}),
      createdAt: new Date().toISOString(),
    };

    await writeFile(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

    const webStat = webPdfUrl
      ? await stat(path.join(outDir, 'edition-web.pdf')).catch(() => null)
      : null;

    console.log(`\n✔ Flipbook ready: /magazine/flip/${slug}`);
    console.log(`  ${pages.length} pages · ${Math.round(pageWidth)}×${Math.round(pageHeight)}px`);
    if (linkCount) {
      const linkedPages = pages.filter((page) => page.hotspots?.length).length;
      console.log(`  ${linkCount} links on ${linkedPages} pages`);
    }
    const adCount = pages.filter((page) => page.ad).length;
    if (adCount) {
      const houseCount = pages.filter((page) => page.ad?.house).length;
      console.log(`  ${adCount} advert pages (${adCount - houseCount} sold · ${houseCount} house CTA)`);
    }
    if (webStat) {
      console.log(
        `  download: ${(webStat.size / 1024 / 1024).toFixed(1)} MB screen PDF · ${(fileStat.size / 1024 / 1024).toFixed(1)} MB print master archived`,
      );
    }
    console.log('');
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
