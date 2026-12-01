/** This preview can never be enabled in a production build. */
export function isLocalFlipbookPreview(): boolean {
  return process.env.NODE_ENV === 'development' && process.env.FLIPBOOK_LOCAL_PREVIEW === '1';
}

export function isFlipbookPreviewPath(pathname: string): boolean {
  return pathname === '/magazine/flip' ||
    pathname.startsWith('/magazine/flip/') ||
    pathname.startsWith('/uploads/magazine-flipbooks/') ||
    pathname.startsWith('/_next/') ||
    pathname === '/images/logo-nav-v3.png' ||
    pathname === '/favicon.ico';
}
