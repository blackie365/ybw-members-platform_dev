import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  deleteEdition,
  discardJob,
  findActiveJob,
  getFlipbookJobsRoot,
  getFlipbookOutRoot,
  getJobWithLog,
  listJobs,
  prepareJob,
  readJob,
  reconcileJobs,
  updateJob,
  writeEditionJson,
} from '../jobs';

let root: string;
let storage: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'flipbook-jobs-test-'));
  storage = path.join(root, 'storage');
  await mkdir(storage, { recursive: true });
  vi.stubEnv('FLIPBOOK_JOBS_DIR', path.join(root, 'jobs'));
  vi.stubEnv('STORAGE_VPS_ROOT', storage);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const input = {
  slug: 'ybw-test-2026',
  label: 'Test 2026',
  publishDate: '2026-12-01',
};

describe('flipbook jobs', () => {
  it('resolves job and edition roots from the environment', () => {
    expect(getFlipbookJobsRoot()).toBe(path.join(root, 'jobs'));
    expect(getFlipbookOutRoot()).toBe(path.join(storage, 'magazine-flipbooks'));
  });

  it('creates, reads and updates a queued job', async () => {
    const { job, sourcePath } = await prepareJob(input);
    expect(job.status).toBe('queued');
    expect(job.outRoot).toBe(path.join(storage, 'magazine-flipbooks'));
    expect(sourcePath).toBe(path.join(root, 'jobs', job.id, 'source.pdf'));

    const read = await readJob(job.id);
    expect(read?.slug).toBe('ybw-test-2026');

    await updateJob(job.id, { status: 'done', pageCount: 76 });
    expect((await readJob(job.id))?.pageCount).toBe(76);
    expect((await listJobs())[0]?.status).toBe('done');
  });

  it('exposes the conversion log tail and active-job state', async () => {
    const { job } = await prepareJob(input);
    await writeFile(
      path.join(getFlipbookJobsRoot(), job.id, 'job.log'),
      'rendering page 1\nrendering page 2\n',
    );

    expect((await getJobWithLog(job.id))?.log).toContain('rendering page 2');
    expect((await findActiveJob())?.id).toBe(job.id);

    await updateJob(job.id, { status: 'failed', error: 'boom' });
    expect(await findActiveJob()).toBeNull();
  });

  it('discards an unfinished job folder', async () => {
    const { job } = await prepareJob(input);
    const dir = path.join(getFlipbookJobsRoot(), job.id);
    expect(await stat(dir)).toBeTruthy();
    await discardJob(job.id);
    expect(await stat(dir).catch(() => null)).toBeNull();
  });

  it('marks abandoned conversions as failed', async () => {
    const { job } = await prepareJob(input);
    await updateJob(job.id, {
      status: 'running',
      pid: 999_999,
      createdAt: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
    });

    await reconcileJobs();
    const reconciled = await readJob(job.id);
    expect(reconciled?.status).toBe('failed');
    expect(reconciled?.error).toMatch(/stopped before it finished/);
    expect(await findActiveJob()).toBeNull();
  });

  it('does not fail a conversion that has just started', async () => {
    const { job } = await prepareJob(input);
    await updateJob(job.id, { status: 'running', pid: 999_999 });

    await reconcileJobs();
    expect((await readJob(job.id))?.status).toBe('running');
  });

  it('writes edition config files inside the edition root', async () => {
    await writeEditionJson(input.slug, 'ads.json', {
      '14': { href: 'https://example.com', label: 'Example' },
    });

    const raw = await readFile(
      path.join(getFlipbookOutRoot(), input.slug, 'ads.json'),
      'utf8',
    );
    expect(JSON.parse(raw)).toEqual({
      '14': { href: 'https://example.com', label: 'Example' },
    });

    await expect(writeEditionJson('../escape', 'ads.json', {})).rejects.toThrow();
  });

  it('deletes only a published edition inside the edition root', async () => {
    const dir = path.join(getFlipbookOutRoot(), input.slug);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'manifest.json'), '{}');

    expect(await deleteEdition(input.slug)).toBe(true);
    expect(await stat(dir).catch(() => null)).toBeNull();

    expect(await deleteEdition('../escape')).toBe(false);
    expect(await deleteEdition('does-not-exist')).toBe(false);
  });
});
