import { NextRequest, NextResponse } from 'next/server';
import { createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { requireFlipbookAdmin } from '@/features/flipbook/server/admin';
import {
  converterStatus,
  discardJob,
  findActiveJob,
  getFlipbookOutRoot,
  listJobs,
  prepareJob,
  reconcileJobs,
  spawnJob,
  writeEditionJson,
} from '@/features/flipbook/server/jobs';
import { listFlipbooks } from '@/features/flipbook/server/manifest';
import { isValidFlipbookSlug, slugifyFlipbook } from '@/features/flipbook/domain/slug';
import { parseAdLinks } from '@/features/flipbook/domain/ads';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const MAX_PDF_BYTES = 250 * 1024 * 1024;

export async function GET() {
  const guard = await requireFlipbookAdmin();
  if (!guard.ok) {
    return NextResponse.json({ success: false, error: guard.error }, { status: guard.status });
  }

  await reconcileJobs();
  const [editions, jobs, converter, active] = await Promise.all([
    listFlipbooks(),
    listJobs(12),
    converterStatus(),
    findActiveJob(),
  ]);

  return NextResponse.json({
    success: true,
    editions,
    jobs,
    converter,
    activeJobId: active?.id ?? null,
  });
}

export async function POST(req: NextRequest) {
  const guard = await requireFlipbookAdmin();
  if (!guard.ok) {
    return NextResponse.json({ success: false, error: guard.error }, { status: guard.status });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json(
      { success: false, error: 'Could not read the upload. Please try again.' },
      { status: 400 },
    );
  }

  const pdf = form.get('pdf');
  if (!pdf || typeof pdf === 'string') {
    return NextResponse.json({ success: false, error: 'Choose a PDF to upload.' }, { status: 400 });
  }
  if (!/\.pdf$/i.test(pdf.name || '')) {
    return NextResponse.json({ success: false, error: 'The file must be a PDF.' }, { status: 400 });
  }
  if (pdf.size <= 0) {
    return NextResponse.json({ success: false, error: 'The PDF is empty.' }, { status: 400 });
  }
  if (pdf.size > MAX_PDF_BYTES) {
    return NextResponse.json(
      { success: false, error: 'The PDF is larger than the 250 MB limit.' },
      { status: 400 },
    );
  }

  const label = String(form.get('label') || '').trim();
  if (!label) {
    return NextResponse.json(
      { success: false, error: 'Add an issue label, e.g. “December 2026–January 2027”.' },
      { status: 400 },
    );
  }
  if (label.length > 120) {
    return NextResponse.json({ success: false, error: 'Issue label is too long.' }, { status: 400 });
  }

  const slug = slugifyFlipbook(String(form.get('slug') || '') || label);
  if (!isValidFlipbookSlug(slug)) {
    return NextResponse.json(
      { success: false, error: 'Slug must contain only letters, numbers and dashes.' },
      { status: 400 },
    );
  }

  const subtitle = String(form.get('subtitle') || '').trim();
  if (subtitle.length > 200) {
    return NextResponse.json({ success: false, error: 'Subtitle is too long.' }, { status: 400 });
  }

  const requestedDate = String(form.get('publishDate') || '').trim();
  const publishDate = requestedDate || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(publishDate) || Number.isNaN(Date.parse(publishDate))) {
    return NextResponse.json(
      { success: false, error: 'Publish date must be a valid date.' },
      { status: 400 },
    );
  }

  const parsedAds = parseAdLinks(String(form.get('ads') || ''));
  if (!parsedAds.ok) {
    return NextResponse.json({ success: false, error: parsedAds.error }, { status: 400 });
  }

  const existing = await stat(path.join(getFlipbookOutRoot(), slug, 'manifest.json')).catch(
    () => null,
  );
  if (existing) {
    return NextResponse.json(
      {
        success: false,
        error: `An edition with the slug “${slug}” already exists. Delete it first or choose another slug.`,
      },
      { status: 409 },
    );
  }

  await reconcileJobs();
  const active = await findActiveJob();
  if (active) {
    return NextResponse.json(
      {
        success: false,
        error: `“${active.label}” is still converting. Wait for it to finish before uploading another edition.`,
        activeJobId: active.id,
      },
      { status: 409 },
    );
  }

  const converter = await converterStatus();
  if (!converter.ok) {
    return NextResponse.json({ success: false, error: converter.error }, { status: 503 });
  }

  const prepared = await prepareJob({
    slug,
    label,
    ...(subtitle ? { subtitle } : {}),
    publishDate,
  });

  try {
    await pipeline(
      Readable.from(pdf.stream() as unknown as AsyncIterable<Uint8Array>),
      createWriteStream(prepared.sourcePath),
    );
    if (Object.keys(parsedAds.ads).length > 0) {
      await writeEditionJson(slug, 'ads.json', parsedAds.ads);
    }
    const job = await spawnJob(prepared.job.id);
    return NextResponse.json({ success: true, job }, { status: 202 });
  } catch (error) {
    await discardJob(prepared.job.id);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Could not start the conversion.',
      },
      { status: 500 },
    );
  }
}
