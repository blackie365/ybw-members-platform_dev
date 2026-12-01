import { auth } from '@clerk/nextjs/server';
import { checkAdmin } from '@/lib/server/auth-utils';

export type FlipbookAdminGuard =
  | { ok: true; userId: string }
  | { ok: false; status: 401 | 403; error: string };

/** Both layers: a Clerk session, then the shared admin check. */
export async function requireFlipbookAdmin(): Promise<FlipbookAdminGuard> {
  const { userId } = await auth();
  if (!userId) return { ok: false, status: 401, error: 'Unauthorized' };

  try {
    await checkAdmin();
    return { ok: true, userId };
  } catch {
    return { ok: false, status: 403, error: 'Admin access required' };
  }
}
