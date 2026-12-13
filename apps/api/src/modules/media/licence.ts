/**
 * Licence classification. Anything that is not clearly a Creative Commons licence or public domain is
 * rejected (null): unknown or empty licence means the asset is never offered.
 * ND (no derivatives) is rejected as well, because audio is converted to MP3 at attach time.
 */
export interface LicenceInfo {
  licence: string;
  licenceUrl: string | null;
  /** NonCommercial: offered, but tagged so it can be purged if the app is ever monetised. */
  nc: boolean;
}

const CC_RE = /^cc[\s-]by((?:[\s-](?:sa|nc|nd))*)(?:[\s-](\d\.\d))?(?:\s+[a-z]{2,3})?$/i;

export function classifyLicence(
  rawShort: string | null | undefined,
  rawUrl?: string | null,
): LicenceInfo | null {
  const raw = (rawShort ?? '').replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  const url = rawUrl && /^https:\/\//i.test(rawUrl) ? rawUrl : null;

  if (/^cc[\s-]?0(?:[\s-]1\.0)?$/i.test(raw) || /^cc zero/i.test(raw)) {
    return {
      licence: 'CC0 1.0',
      licenceUrl: url ?? 'https://creativecommons.org/publicdomain/zero/1.0/',
      nc: false,
    };
  }
  if (/^(public domain|pd(?:[\s-].*)?|pdm|public domain mark(?: 1\.0)?)$/i.test(raw)) {
    return {
      licence: 'Public domain',
      licenceUrl: url ?? 'https://creativecommons.org/publicdomain/mark/1.0/',
      nc: false,
    };
  }
  const m = CC_RE.exec(raw);
  if (!m) return null;
  const flags: string[] = (m[1] ?? '').toLowerCase().match(/sa|nc|nd/g) ?? [];
  if (flags.includes('nd')) return null;
  const version = m[2] ?? null;
  const slug = ['by', ...flags].join('-');
  return {
    licence: raw,
    licenceUrl:
      url ?? (version ? `https://creativecommons.org/licenses/${slug}/${version}/` : null),
    nc: flags.includes('nc'),
  };
}

/** Removes tags and decodes the few entities MediaWiki puts into extmetadata values. */
export function stripHtml(html: string | null | undefined): string {
  return (html ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export const isHttps = (u: unknown): u is string => {
  if (typeof u !== 'string') return false;
  try {
    return new URL(u).protocol === 'https:';
  } catch {
    return false;
  }
};
