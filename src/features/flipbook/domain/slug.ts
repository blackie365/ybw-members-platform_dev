/** Shared by the admin uploader and the job runner (no Node-only imports). */
export function slugifyFlipbook(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

export function isValidFlipbookSlug(slug: string): boolean {
  // 1–120 chars, starts and ends alphanumeric, dashes only in the middle.
  return /^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$/.test(slug);
}
