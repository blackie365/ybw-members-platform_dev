import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  statfs: vi.fn(),
  sendEmail: vi.fn(),
}));

vi.mock('node:fs/promises', () => ({ statfs: mocks.statfs }));
vi.mock('@/lib/email', () => ({ sendEmail: mocks.sendEmail }));

import { GET } from '../route';

const SECRET = 'test-cron-secret';

/** statfs shape using 1000 x 1000-byte blocks so the maths is exact. */
function diskUsage(usedPercent: number) {
  const total = 1_000_000;
  const freeBlocks = Math.round((total - (usedPercent / 100) * total) / 1000);
  return { blocks: 1000, bsize: 1000, bfree: freeBlocks, bavail: freeBlocks };
}

function call(query = '', token = SECRET) {
  const headers = new Headers();
  if (token) headers.set('authorization', `Bearer ${token}`);
  return GET(new Request(`http://localhost/api/cron/disk-check${query}`, { headers }));
}

describe('cron/disk-check', () => {
  const originalSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = SECRET;
    mocks.sendEmail.mockResolvedValue({ success: true, mock: false, deliveredTo: [], senderFrom: 'x@example.com' });
    mocks.statfs.mockResolvedValue(diskUsage(60));
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = originalSecret;
  });

  it('rejects a missing or wrong bearer token', async () => {
    const missing = await call('', '');
    expect(missing.status).toBe(401);

    const wrong = await call('', 'not-the-secret');
    expect(wrong.status).toBe(401);
    expect(mocks.statfs).not.toHaveBeenCalled();
  });

  it('returns 503 when CRON_SECRET is not configured', async () => {
    delete process.env.CRON_SECRET;
    const res = await call('', 'anything');
    expect(res.status).toBe(503);
  });

  it('reports usage without emailing while below the threshold', async () => {
    const res = await call();
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.usedPercent).toBe(60);
    expect(body.overThreshold).toBe(false);
    expect(body.alertSent).toBe(false);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('emails the editors when usage crosses the threshold', async () => {
    mocks.statfs.mockResolvedValue(diskUsage(90));
    const res = await call();

    const body = await res.json();
    expect(body.usedPercent).toBe(90);
    expect(body.overThreshold).toBe(true);
    expect(body.alertSent).toBe(true);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);

    const email = mocks.sendEmail.mock.calls[0][0];
    expect(email.subject).toContain('90.0%');
    expect(email.text).toContain('Ghost CMS');
    expect(email.to).toEqual(expect.arrayContaining([expect.stringContaining('@')]));
  });

  it('honours a custom threshold', async () => {
    mocks.statfs.mockResolvedValue(diskUsage(60));
    const res = await call('?threshold=50');

    const body = await res.json();
    expect(body.threshold).toBe(50);
    expect(body.overThreshold).toBe(true);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
  });

  it('does not email in dry-run mode even when over the threshold', async () => {
    mocks.statfs.mockResolvedValue(diskUsage(95));
    const res = await call('?dryRun=1');

    const body = await res.json();
    expect(body.overThreshold).toBe(true);
    expect(body.dryRun).toBe(true);
    expect(body.alertSent).toBe(false);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });
});
