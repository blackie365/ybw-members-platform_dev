import { NextRequest, NextResponse } from 'next/server';
import { requireFlipbookAdmin } from '@/features/flipbook/server/admin';
import { getJobWithLog } from '@/features/flipbook/server/jobs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface JobRouteProps {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, { params }: JobRouteProps) {
  const guard = await requireFlipbookAdmin();
  if (!guard.ok) {
    return NextResponse.json({ success: false, error: guard.error }, { status: guard.status });
  }

  const { id } = await params;
  const job = await getJobWithLog(id);
  if (!job) {
    return NextResponse.json({ success: false, error: 'Job not found.' }, { status: 404 });
  }

  return NextResponse.json({ success: true, job });
}
