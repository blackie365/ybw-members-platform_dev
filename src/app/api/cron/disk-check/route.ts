import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { statfs } from 'node:fs/promises';
import { config } from '@/lib/config';
import { sendEmail } from '@/lib/email';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Daily disk-space guard for the VPS.
 *
 * On 1 Dec 2026 the host filled to 94% (mostly stale app releases), Kubernetes
 * raised DiskPressure and evicted the Ghost CMS and MySQL pods, which looked
 * like "all Ghost content has disappeared". The data was intact. This endpoint
 * runs before that point and emails the editors so space can be freed first.
 *
 * Triggered by deploy/ybw-disk-check.timer. Optional query params:
 *   ?threshold=85   override the alert threshold (percent used)
 *   ?dryRun=1       report usage without sending an email
 */
const DEFAULT_THRESHOLD = 85;

function secretsEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function isAuthorized(req: Request): 'ok' | 'not-configured' | 'denied' {
  const envSecret = process.env.CRON_SECRET;
  if (!envSecret) return 'not-configured';
  const header = req.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return 'denied';
  return secretsEqual(token, envSecret) ? 'ok' : 'denied';
}

function parseThreshold(raw: string | null): number {
  if (!raw) return DEFAULT_THRESHOLD;
  const value = Number(raw);
  if (!Number.isFinite(value)) return DEFAULT_THRESHOLD;
  return Math.min(100, Math.max(1, Math.round(value)));
}

function toGb(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

export async function GET(req: Request) {
  return handle(req);
}

export async function POST(req: Request) {
  return handle(req);
}

async function handle(req: Request) {
  const auth = isAuthorized(req);
  if (auth === 'not-configured') {
    return NextResponse.json(
      {
        success: false,
        error:
          'CRON_SECRET is not configured on this deploy. Add CRON_SECRET to /srv/ybw-frontend/.env.local and restart ybw-frontend.service.',
      },
      { status: 503 },
    );
  }
  if (auth === 'denied') {
    return NextResponse.json(
      { success: false, error: 'Unauthorized — missing or invalid Authorization: Bearer token.' },
      { status: 401 },
    );
  }

  const url = new URL(req.url);
  const threshold = parseThreshold(url.searchParams.get('threshold'));
  const dryRun = url.searchParams.get('dryRun') === '1';
  const diskPath = process.env.DISK_CHECK_PATH || '/';

  try {
    const stats = await statfs(diskPath);
    const totalBytes = stats.blocks * stats.bsize;
    const freeBytes = stats.bavail * stats.bsize;
    const usedBytes = totalBytes - stats.bfree * stats.bsize;
    const usedPercent = totalBytes > 0 ? (usedBytes / totalBytes) * 100 : 0;
    const usedPercentLabel = usedPercent.toFixed(1);
    const overThreshold = usedPercent >= threshold;

    let alertSent = false;
    if (overThreshold && !dryRun) {
      const result = await sendEmail({
        to: config.adminAlertRecipients,
        subject: `⚠️ YBW server disk ${usedPercentLabel}% full`,
        text: [
          `The web server disk (${diskPath}) is ${usedPercentLabel}% full.`,
          '',
          `Used: ${toGb(usedBytes)} of ${toGb(totalBytes)}`,
          `Free: ${toGb(freeBytes)}`,
          `Alert threshold: ${threshold}%`,
          '',
          'When this disk fills, Kubernetes may evict the Ghost CMS and MySQL pods,',
          'which makes the magazine site look empty even though the content is safe.',
          '',
          'Free space by pruning old releases in /srv/ybw-frontend-releases or',
          'clearing logs. See deploy-vps.yml for the automatic release retention.',
          '',
          `Checked: ${new Date().toISOString()}`,
        ].join('\n'),
      });
      alertSent = result.success && !result.mock;
    }

    if (overThreshold) {
      console.warn(
        `[cron/disk-check] disk ${usedPercentLabel}% used (threshold ${threshold}%) path=${diskPath} alertSent=${alertSent} dryRun=${dryRun}`,
      );
    }

    return NextResponse.json({
      success: true,
      path: diskPath,
      totalBytes,
      usedBytes,
      freeBytes,
      usedPercent: Math.round(usedPercent * 10) / 10,
      threshold,
      overThreshold,
      alertSent,
      dryRun,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[cron/disk-check] failed:', message);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
