/**
 * Ad-page links for a new edition.
 *
 * The converter reads `<edition>/ads.json`; editors supply the same data as
 * one line per page:
 *
 *   14 = https://advertiser.co.uk | Advertiser name
 *   33 = /advertise
 *   39
 *
 * A page with no URL gets the generic house CTA, so unsold space still has a
 * click-through. Kept in the domain layer so the upload form, the API and the
 * tests share one parser.
 */

export interface AdLinkEntry {
  href?: string;
  label?: string;
}

export type AdLinkParseResult =
  | { ok: true; ads: Record<string, AdLinkEntry> }
  | { ok: false; error: string };

const MAX_PAGE = 999;
const MAX_LABEL = 60;

export function isAllowedAdHref(href: string): boolean {
  return /^https?:\/\/[^\s]+$/i.test(href) ||
    /^(mailto:|tel:)[^\s]+$/i.test(href) ||
    /^\/(?!\/)[^\s\\]*$/.test(href);
}

export function defaultAdLabel(href: string): string {
  try {
    const url = new URL(href);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      return url.hostname.replace(/^www\./i, '') || 'Visit advertiser';
    }
  } catch {
    // Relative links and mailto/tel have no hostname.
  }
  if (/^mailto:/i.test(href)) return 'Email us';
  if (/^tel:/i.test(href)) return 'Call us';
  return 'Find out more';
}

export function parseAdLinks(raw: string): AdLinkParseResult {
  const ads: Record<string, AdLinkEntry> = {};
  const lines = String(raw || '').split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line || line.startsWith('#')) continue;

    const separator = line.indexOf('=');
    const pageText = (separator === -1 ? line : line.slice(0, separator)).trim();
    if (!/^\d+$/.test(pageText)) {
      return {
        ok: false,
        error: `Line ${index + 1}: start with a page number, e.g. “14 = https://example.com”.`,
      };
    }

    const page = Number(pageText);
    if (page < 1 || page > MAX_PAGE) {
      return { ok: false, error: `Line ${index + 1}: page numbers must be between 1 and ${MAX_PAGE}.` };
    }

    const key = String(page);
    if (ads[key]) {
      return { ok: false, error: `Line ${index + 1}: page ${page} is listed more than once.` };
    }

    let rest = separator === -1 ? '' : line.slice(separator + 1).trim();
    let label = '';
    const labelBar = rest.indexOf('|');
    if (labelBar !== -1) {
      label = rest.slice(labelBar + 1).trim();
      rest = rest.slice(0, labelBar).trim();
    }

    if (label.length > MAX_LABEL) {
      return {
        ok: false,
        error: `Line ${index + 1}: keep the advertiser label under ${MAX_LABEL} characters.`,
      };
    }

    if (!rest) {
      ads[key] = { label: label || 'Advertise here' };
      continue;
    }

    if (!isAllowedAdHref(rest)) {
      return {
        ok: false,
        error: `Line ${index + 1}: “${rest}” is not a valid link. Use an https:// address or a path such as /advertise.`,
      };
    }

    ads[key] = { href: rest, label: label || defaultAdLabel(rest) };
  }

  return { ok: true, ads };
}
