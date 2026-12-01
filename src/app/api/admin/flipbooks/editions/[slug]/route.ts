import { NextRequest, NextResponse } from 'next/server';
import { requireFlipbookAdmin } from '@/features/flipbook/server/admin';
import { deleteEdition } from '@/features/flipbook/server/jobs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface EditionRouteProps {
  params: Promise<{ slug: string }>;
}

export async function DELETE(_req: NextRequest, { params }: EditionRouteProps) {
  const guard = await requireFlipbookAdmin();
  if (!guard.ok) {
    return NextResponse.json({ success: false, error: guard.error }, { status: guard.status });
  }

  const { slug } = await params;
  const deleted = await deleteEdition(slug);
  if (!deleted) {
    return NextResponse.json({ success: false, error: 'Edition not found.' }, { status: 404 });
  }

  return NextResponse.json({ success: true });
}
