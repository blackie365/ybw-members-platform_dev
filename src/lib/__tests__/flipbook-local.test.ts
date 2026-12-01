import { afterEach, describe, expect, it, vi } from 'vitest';
import { isFlipbookPreviewPath, isLocalFlipbookPreview } from '../flipbook-local';

afterEach(() => { vi.unstubAllEnvs(); });

describe('local-only preview', () => {
  it('requires explicit development opt-in', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('FLIPBOOK_LOCAL_PREVIEW', '');
    expect(isLocalFlipbookPreview()).toBe(false);
    vi.stubEnv('FLIPBOOK_LOCAL_PREVIEW', '1');
    expect(isLocalFlipbookPreview()).toBe(true);
    vi.stubEnv('NODE_ENV', 'production');
    expect(isLocalFlipbookPreview()).toBe(false);
  });

  it.each(['/api/stripe/checkout', '/admin', '/dashboard', '/news', '/magazine/flip-other'])(
    'blocks unrelated app/API path %s', (pathname) => {
      expect(isFlipbookPreviewPath(pathname)).toBe(false);
    },
  );

  it.each(['/magazine/flip', '/magazine/flip/test-issue', '/uploads/magazine-flipbooks/test-issue/page-001.webp', '/_next/static/app.js'])(
    'allows local flipbook path %s', (pathname) => {
      expect(isFlipbookPreviewPath(pathname)).toBe(true);
    },
  );
});
