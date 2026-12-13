import { execFileSync, spawn } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { access, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isValidFlipbookSlug } from '../domain/slug';

/**
 * Conversion jobs for the admin uploader.
 *
 * The PDF is stored outside the public uploads tree and a detached Node process
 * runs `scripts/magazine/run-job.ts`, so a slow render never blocks a request.
 * Job state is plain JSON on disk, which survives app restarts and deploys.
 */

export type FlipbookJobStatus = 'queued' | 'running' | 'done' | 'failed';

export interface FlipbookJob {
  id: string;
  issueId?: string;
  slug: string;
  label: string;
  subtitle?: string;
  publishDate: string;
  status: FlipbookJobStatus;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
  pageCount?: number;
  pid?: number;
  /** Absolute output root; the converter writes `<outRoot>/<slug>/`. */
  outRoot: string;
}

export interface FlipbookJobWithLog extends FlipbookJob {
  log: string;
}

/** Where finished editions live, matching scripts/magazine/pdf-to-flipbook.ts. */
export function getFlipbookOutRoot(): string {
  const storage = process.env.STORAGE_VPS_ROOT?.trim();
  return storage
    ? path.join(storage, 'magazine-flipbooks')
    : path.join(process.cwd(), 'public', 'uploads', 'magazine-flipbooks');
}

/**
 * Job files must not be publicly served, so keep them beside — never inside —
 * the uploads folder that nginx exposes.
 */
export function getFlipbookJobsRoot(): string {
  const explicit = process.env.FLIPBOOK_JOBS_DIR?.trim();
  if (explicit) return explicit;
  const storage = process.env.STORAGE_VPS_ROOT?.trim();
  if (storage) return path.join(path.dirname(storage), 'flipbook-jobs');
  return path.join(process.cwd(), '.flipbook-jobs');
}

function jobDir(id: string): string {
  return path.join(getFlipbookJobsRoot(), id);
}

function isJobId(value: string): boolean {
  return /^[0-9a-f-]{36}$/i.test(value);
}

async function writeJson(file: string, value: unknown): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`);
  await rename(tmp, file);
}

async function readJobFile(dir: string): Promise<FlipbookJob | null> {
  try {
    const raw = await readFile(path.join(dir, 'job.json'), 'utf8');
    const job = JSON.parse(raw) as FlipbookJob;
    if (!job || typeof job.id !== 'string' || typeof job.slug !== 'string') return null;
    if (!isValidFlipbookSlug(job.slug)) return null;
    return job;
  } catch {
    return null;
  }
}

export interface PreparedJob {
  job: FlipbookJob;
  dir: string;
  sourcePath: string;
}

export async function prepareJob(input: {
  issueId?: string;
  slug: string;
  label: string;
  subtitle?: string;
  publishDate: string;
}): Promise<PreparedJob> {
  if (!isValidFlipbookSlug(input.slug)) throw new Error('Invalid flipbook slug');

  const id = randomUUID();
  const dir = jobDir(id);
  await mkdir(dir, { recursive: true });

  const job: FlipbookJob = {
    id,
    ...(input.issueId ? { issueId: input.issueId } : {}),
    slug: input.slug,
    label: input.label,
    ...(input.subtitle ? { subtitle: input.subtitle } : {}),
    publishDate: input.publishDate,
    status: 'queued',
    createdAt: new Date().toISOString(),
    outRoot: getFlipbookOutRoot(),
  };

  await writeJson(path.join(dir, 'job.json'), job);
  return { job, dir, sourcePath: path.join(dir, 'source.pdf') };
}

export async function discardJob(id: string): Promise<void> {
  if (!isJobId(id)) return;
  await rm(jobDir(id), { recursive: true, force: true }).catch(() => undefined);
}

export async function updateJob(id: string, patch: Partial<FlipbookJob>): Promise<FlipbookJob | null> {
  if (!isJobId(id)) return null;
  const dir = jobDir(id);
  const current = await readJobFile(dir);
  if (!current) return null;
  const next = { ...current, ...patch, id: current.id };
  await writeJson(path.join(dir, 'job.json'), next);
  return next;
}

export async function readJob(id: string): Promise<FlipbookJob | null> {
  if (!isJobId(id)) return null;
  return readJobFile(jobDir(id));
}

export async function listJobs(limit = 20): Promise<FlipbookJob[]> {
  const root = getFlipbookJobsRoot();
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  const jobs: FlipbookJob[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const job = await readJobFile(path.join(root, entry.name));
    if (job) jobs.push(job);
  }

  return jobs
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
    .slice(0, Math.max(1, limit));
}

const STALE_AFTER_MS = 45 * 60 * 1000;

function isPidAlive(pid: number | undefined): boolean {
  if (!pid || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to another user.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Mark conversions whose worker disappeared as failed. This covers a deploy or
 * OOM kill that takes the detached process with it; without it the uploader
 * would refuse new editions until the 45-minute watchdog expired.
 */
export async function reconcileJobs(): Promise<void> {
  const jobs = await listJobs(50);
  const cutoff = Date.now() - 2 * 60 * 1000;

  for (const job of jobs) {
    if (job.status !== 'running' && job.status !== 'queued') continue;
    if (Date.parse(job.createdAt) > cutoff) continue;

    // Re-read so a worker that finished in the meantime is not overwritten.
    const current = await readJob(job.id);
    if (!current || (current.status !== 'running' && current.status !== 'queued')) continue;
    if (isPidAlive(current.pid)) continue;

    await updateJob(current.id, {
      status: 'failed',
      finishedAt: new Date().toISOString(),
      error:
        'The conversion stopped before it finished (the server may have restarted). Upload the PDF again.',
    });
  }
}

/** A queued/running job younger than the watchdog window; older ones are stale. */
export async function findActiveJob(): Promise<FlipbookJob | null> {
  const jobs = await listJobs(30);
  const cutoff = Date.now() - STALE_AFTER_MS;
  return (
    jobs.find(
      (job) =>
        (job.status === 'queued' || job.status === 'running') &&
        Date.parse(job.createdAt) > cutoff,
    ) ?? null
  );
}

async function readLogTail(logPath: string, maxLines: number): Promise<string> {
  try {
    const info = await stat(logPath);
    if (!info.size) return '';
    const start = Math.max(0, info.size - 64 * 1024);
    const length = info.size - start;
    const handle = await open(logPath, 'r');
    try {
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, start);
      return buffer
        .toString('utf8')
        .split('\n')
        .slice(-maxLines)
        .join('\n');
    } finally {
      await handle.close();
    }
  } catch {
    return '';
  }
}

export async function getJobWithLog(id: string): Promise<FlipbookJobWithLog | null> {
  const job = await readJob(id);
  if (!job) return null;
  const log = await readLogTail(path.join(jobDir(id), 'job.log'), 60);
  return { ...job, log };
}

export async function converterStatus(): Promise<{ ok: boolean; error?: string }> {
  try {
    execFileSync('pdfinfo', ['-v'], { stdio: 'ignore', timeout: 5000 });
    return { ok: true };
  } catch {
    return {
      ok: false,
      error:
        'PDF tools are not installed on this server. Install poppler-utils (pdfinfo, pdftoppm, pdftotext) and try again.',
    };
  }
}

/**
 * Start the detached conversion worker. The parent closes its log handle
 * immediately; the child keeps its own descriptor.
 */
export async function spawnJob(id: string): Promise<FlipbookJob> {
  const job = await readJob(id);
  if (!job) throw new Error('Job not found');

  const dir = jobDir(id);
  const logPath = path.join(dir, 'job.log');
  const tsxCli = path.join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const worker = path.join(process.cwd(), 'scripts', 'magazine', 'run-job.ts');

  await access(tsxCli).catch(() => {
    throw new Error('tsx is not available in this deployment; cannot start the converter.');
  });
  await access(worker).catch(() => {
    throw new Error('scripts/magazine/run-job.ts is missing from this deployment.');
  });

  const fd = openSync(logPath, 'a');
  try {
    const child = spawn(process.execPath, [tsxCli, worker, dir], {
      cwd: process.cwd(),
      detached: true,
      stdio: ['ignore', fd, fd],
      env: process.env,
    });
    child.unref();
    return (await updateJob(id, { pid: child.pid })) ?? job;
  } catch (error) {
    await updateJob(id, {
      status: 'failed',
      finishedAt: new Date().toISOString(),
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => undefined);
    throw error;
  } finally {
    closeSync(fd);
  }
}

/**
 * Write an edition-level config file (currently `ads.json`) before the
 * converter runs. Kept inside the edition root and written atomically.
 */
export async function writeEditionJson(
  slug: string,
  name: 'ads.json',
  value: unknown,
): Promise<void> {
  if (!isValidFlipbookSlug(slug)) throw new Error('Invalid flipbook slug');
  if (!/^[a-z]+\.json$/.test(name)) throw new Error('Invalid edition file name');

  const root = path.resolve(getFlipbookOutRoot());
  const dir = path.resolve(path.join(root, slug));
  if (!dir.startsWith(`${root}${path.sep}`)) throw new Error('Invalid edition path');

  await mkdir(dir, { recursive: true });
  const target = path.join(dir, name);
  const tmp = `${target}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`);
  await rename(tmp, target);
}

/** Remove a published edition folder, but only inside the flipbook root. */
export async function deleteEdition(slug: string): Promise<boolean> {
  if (!isValidFlipbookSlug(slug)) return false;
  const root = path.resolve(getFlipbookOutRoot());
  const dir = path.resolve(path.join(root, slug));
  if (!dir.startsWith(`${root}${path.sep}`)) return false;

  const manifest = await stat(path.join(dir, 'manifest.json')).catch(() => null);
  if (!manifest?.isFile()) return false;

  await rm(dir, { recursive: true, force: true });
  return true;
}
