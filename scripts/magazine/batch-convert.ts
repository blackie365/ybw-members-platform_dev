#!/usr/bin/env tsx
/**
 * batch-convert — turn a folder of back-issue PDFs into flipbooks.
 *
 * Usage:
 *   pnpm magazine:batch <dir> [options]
 *
 * Options:
 *   --out=<dir>          Output root (default public/uploads/magazine-flipbooks)
 *   --title=<title>      Edition title for every issue (default "Yorkshire BusinessWoman")
 *   --width=<px>         Max page image width (default 1600)
 *   --quality=<1-100>    WebP quality (default 82)
 *   --dpi=<n>            Rasterisation DPI (default 240)
 *   --no-web-pdf         Skip the lightweight screen PDF
 *   --dry-run            Print what would be converted, then stop
 *
 * Each PDF becomes /magazine/flip/<slug>, where the slug comes from the file
 * name ("ybw_October_2026.pdf" -> "ybw-october-2026") and the issue label is
 * read from any month/year in the file name ("October 2026"). Files that are
 * already converted are skipped, so the folder can be re-run safely as more
 * issues arrive.
 */

import { execFileSync } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

interface Options {
  dir: string;
  out?: string;
  title: string;
  width: number;
  quality: number;
  dpi: number;
  webPdf: boolean;
  dryRun: boolean;
}

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];
const MONTH_ABBR = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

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

  const dir = positional[0];
  if (!dir) fail('No folder supplied.\n  pnpm magazine:batch <dir>');

  const stringFlag = (key: string): string | undefined => {
    const value = flags.get(key);
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  };
  const numberFlag = (key: string, fallback: number): number => {
    const value = Number(stringFlag(key));
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };

  return {
    dir: path.resolve(dir),
    out: stringFlag('out'),
    title: stringFlag('title') || 'Yorkshire BusinessWoman',
    width: numberFlag('width', 1600),
    quality: Math.min(100, Math.max(1, numberFlag('quality', 82))),
    dpi: numberFlag('dpi', 240),
    webPdf: flags.get('no-web-pdf') !== true,
    dryRun: flags.get('dry-run') === true,
  };
}

/** "ybw_APRil-MAY_2026" -> "April–May 2026" (null when nothing matches). */
function labelFromName(fileName: string): string | null {
  const cleaned = fileName.replace(/\.[^.]+$/, '').replace(/[_\-.]+/g, ' ');
  const words = cleaned.split(/\s+/).filter(Boolean);

  const found: string[] = [];
  let year: string | null = null;

  for (const word of words) {
    const lower = word.toLowerCase();
    const full = MONTHS.indexOf(lower);
    const abbr = MONTH_ABBR.indexOf(lower);
    if (full >= 0) found.push(MONTHS[full][0].toUpperCase() + MONTHS[full].slice(1));
    else if (abbr >= 0) found.push(MONTHS[abbr][0].toUpperCase() + MONTHS[abbr].slice(1));
    if (/^(19|20)\d{2}$/.test(word)) year = word;
  }

  if (!found.length && !year) return null;
  const months = found.length > 1 ? `${found[0]}–${found[found.length - 1]}` : found[0];
  return [months, year].filter(Boolean).join(' ');
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));

  const info = await stat(opts.dir).catch(() => null);
  if (!info?.isDirectory()) fail(`Not a folder: ${opts.dir}`);

  const pdfs = (await readdir(opts.dir))
    .filter((name) => /\.pdf$/i.test(name) && !name.startsWith('.'))
    .sort((a, b) => a.localeCompare(b));

  if (!pdfs.length) fail(`No PDFs in ${opts.dir}`);

  console.log(`\n  ${pdfs.length} PDF${pdfs.length === 1 ? '' : 's'} in ${opts.dir}\n`);

  const outRoot = opts.out
    ? path.resolve(opts.out)
    : process.env.STORAGE_VPS_ROOT?.trim()
      ? path.join(process.env.STORAGE_VPS_ROOT.trim(), 'magazine-flipbooks')
      : path.join(process.cwd(), 'public', 'uploads', 'magazine-flipbooks');

  let converted = 0;
  let skipped = 0;
  const failed: string[] = [];

  for (const [index, name] of pdfs.entries()) {
    const file = path.join(opts.dir, name);
    const slug = slugify(name.replace(/\.pdf$/i, ''));
    const label = labelFromName(name);

    const already = await stat(path.join(outRoot, slug, 'manifest.json')).catch(() => null);
    if (already) {
      skipped += 1;
      console.log(`  [${index + 1}/${pdfs.length}] ${name} — already converted, skipping`);
      continue;
    }

    console.log(`  [${index + 1}/${pdfs.length}] ${name} → ${slug}${label ? ` (${label})` : ''}`);

    if (opts.dryRun) continue;

    const args = [
      '-s',
      'magazine:pdf-to-flipbook',
      file,
      `--slug=${slug}`,
      `--title=${opts.title}`,
      `--dpi=${opts.dpi}`,
      `--width=${opts.width}`,
      `--quality=${opts.quality}`,
    ];
    if (label) args.push(`--label=${label}`);
    if (opts.out) args.push(`--out=${opts.out}`);
    if (!opts.webPdf) args.push('--no-web-pdf');

    try {
      execFileSync('pnpm', args, { stdio: 'inherit' });
      converted += 1;
    } catch {
      failed.push(name);
      console.error(`  ✖ ${name} failed — continuing`);
    }
  }

  console.log(
    `\n  ${converted} converted · ${skipped} skipped · ${failed.length} failed${
      opts.dryRun ? ' (dry run)' : ''
    }`,
  );
  if (failed.length) {
    console.error(`  Failed: ${failed.join(', ')}\n`);
    process.exit(1);
  }
  console.log('');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
