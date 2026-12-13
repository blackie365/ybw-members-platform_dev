#!/usr/bin/env tsx
/**
 * run-job — executes one admin upload job in the background.
 *
 * Started detached by `src/features/flipbook/server/jobs.ts`; writes its own
 * status back to `job.json` so the admin page can poll it. All output goes to
 * the job's `job.log`.
 *
 * This deliberately lives outside Next so a render cannot block a request and
 * so a deploy/restart does not kill an in-flight conversion.
 */

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { readJob, updateJob } from '../../src/features/flipbook/server/jobs';

const MAX_CONVERSION_MS = 30 * 60 * 1000;

function timestamp(): string {
  return new Date().toISOString();
}

function fail(message: string): never {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

async function promoteLinkedIssue(job: Awaited<ReturnType<typeof readJob>>): Promise<void> {
  if (!job?.issueId) return;

  const { getMagazineReadStore } = await import('../../src/features/magazine/server/read-store');
  const { getMagazineWriteStore } = await import('../../src/features/magazine/server/write-store');

  const issue = await getMagazineReadStore().getMagazineIssue(String(job.issueId));
  if (!issue) {
    throw new Error(`Linked magazine issue ${job.issueId} no longer exists.`);
  }

  const writeStore = getMagazineWriteStore();
  await writeStore.updateIssue(String(job.issueId), {
    published: true,
    updatedAt: new Date().toISOString(),
  });
  await writeStore.setFeaturedFlipbookIssue(String(job.issueId));
  await writeStore.setLatestIssue(String(job.issueId));
  console.log(`[run-job] ${timestamp()} promoted issue ${job.issueId} after flipbook success`);
}

async function main(): Promise<void> {
  const jobDir = process.argv[2];
  if (!jobDir) fail('No job directory supplied.');

  const job = await readJob(path.basename(jobDir));
  if (!job) fail(`Job not found: ${jobDir}`);

  console.log(`[run-job] ${timestamp()} starting ${job.slug}`);
  await updateJob(job.id, {
    status: 'running',
    startedAt: new Date().toISOString(),
    error: undefined,
  });

  const source = path.join(jobDir, 'source.pdf');
  if (!existsSync(source)) {
    await updateJob(job.id, {
      status: 'failed',
      finishedAt: new Date().toISOString(),
      error: 'The uploaded PDF is missing from the job folder.',
    });
    fail('source.pdf is missing');
  }

  const tsxCli = path.join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const converter = path.join(process.cwd(), 'scripts', 'magazine', 'pdf-to-flipbook.ts');
  const args = [
    tsxCli,
    converter,
    source,
    `--slug=${job.slug}`,
    '--title=Yorkshire BusinessWoman',
    `--label=${job.label}`,
    `--date=${job.publishDate}`,
    `--out=${job.outRoot}`,
    // 240 dpi on the ~170mm trim gives the same 1600px page width as the
    // existing editions. withoutEnlargement means 150 dpi would quietly
    // produce smaller pages instead.
    '--dpi=240',
    '--width=1600',
    '--quality=82',
    '--ad-href=/advertise',
    '--ad-label=Advertise here',
  ];
  if (job.subtitle) args.push(`--subtitle=${job.subtitle}`);

  try {
    execFileSync(process.execPath, args, {
      cwd: process.cwd(),
      env: process.env,
      stdio: 'inherit',
      timeout: MAX_CONVERSION_MS,
    });

    const manifestPath = path.join(job.outRoot, job.slug, 'manifest.json');
    if (!existsSync(manifestPath)) {
      throw new Error('Conversion finished but no manifest.json was written.');
    }

    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
      pageCount?: number;
    };

    await promoteLinkedIssue(job);

    await updateJob(job.id, {
      status: 'done',
      finishedAt: new Date().toISOString(),
      pageCount: typeof manifest.pageCount === 'number' ? manifest.pageCount : undefined,
      error: undefined,
    });

    // The converter archives the print master as `<edition>/edition.pdf`, so
    // the uploaded copy is now a duplicate. Keeping it would leave up to
    // 250 MB per issue in the jobs folder.
    await rm(source, { force: true }).catch(() => undefined);
    console.log(`[run-job] ${timestamp()} done: /magazine/flip/${job.slug}`);
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error);
    const timedOut = /ETIMEDOUT|timed out/i.test(raw);
    const message = timedOut
      ? `Conversion timed out after ${Math.round(MAX_CONVERSION_MS / 60000)} minutes.`
      : raw.slice(0, 500);

    await updateJob(job.id, {
      status: 'failed',
      finishedAt: new Date().toISOString(),
      error: message,
    });
    console.error(`[run-job] ${timestamp()} failed: ${message}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
