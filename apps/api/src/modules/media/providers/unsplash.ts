import type { ImageProvider } from '@gvs/shared';
import type { SafeFetch } from '../../../security/safe-fetch.js';
import { isHttps } from '../licence.js';
import type { RichImageCandidate } from '../types.js';

interface Photo {
  id?: string;
  alt_description?: string | null;
  description?: string | null;
  width?: number;
  height?: number;
  urls?: { small?: string; regular?: string };
  links?: { html?: string; download_location?: string };
  user?: { name?: string; links?: { html?: string } };
}

const withUtm = (url: string, appSlug: string) => {
  const u = new URL(url);
  u.searchParams.set('utm_source', appSlug);
  u.searchParams.set('utm_medium', 'referral');
  return u.toString();
};

/** Unsplash: hotlink only (never cached or re-hosted); attribution "Photo by <name> on Unsplash" with utm links. */
export function parseUnsplash(json: { results?: Photo[] }, appSlug: string): RichImageCandidate[] {
  const out: RichImageCandidate[] = [];
  for (const p of json.results ?? []) {
    const name = p.user?.name?.trim();
    const small = p.urls?.small;
    const regular = p.urls?.regular;
    const html = p.links?.html;
    const userHtml = p.user?.links?.html;
    const dl = p.links?.download_location;
    if (!p.id || !name || !isHttps(small) || !isHttps(regular) || !isHttps(html) || !isHttps(dl))
      continue;
    out.push({
      candidateId: '',
      provider: 'unsplash',
      providerRef: p.id,
      thumbUrl: small,
      fullUrl: regular,
      hotlinkOnly: true,
      width: p.width ?? null,
      height: p.height ?? null,
      altText: p.alt_description?.trim() || p.description?.trim() || null,
      author: name,
      authorUrl: isHttps(userHtml) ? withUtm(userHtml, appSlug) : null,
      sourceUrl: withUtm(html, appSlug),
      licence: 'Unsplash License',
      attribution: `Photo by ${name} on Unsplash`,
      cachingAllowed: false,
      source: { licenceUrl: 'https://unsplash.com/license', downloadLocation: dl },
    });
  }
  return out;
}

export function createUnsplashProvider(deps: {
  safeFetch: SafeFetch;
  accessKey: string;
  appSlug: string;
}): ImageProvider {
  return {
    id: 'unsplash',
    async search({ q, page, signal }) {
      const params = new URLSearchParams({ query: q, page: String(page), per_page: '12' });
      const res = await deps.safeFetch(`https://api.unsplash.com/search/photos?${params}`, {
        allowedHosts: ['api.unsplash.com'],
        headers: { Authorization: `Client-ID ${deps.accessKey}`, 'Accept-Version': 'v1' },
        allowedContentTypes: ['application/json'],
        signal: signal as AbortSignal | undefined,
      });
      return parseUnsplash(res.json(), deps.appSlug);
    },
  };
}

/** Download tracking: an event endpoint, called when the user picks the image. Never embeds the image. */
export async function triggerUnsplashDownload(
  safeFetch: SafeFetch,
  downloadLocation: string,
  accessKey: string,
): Promise<void> {
  await safeFetch(downloadLocation, {
    allowedHosts: ['api.unsplash.com'],
    headers: { Authorization: `Client-ID ${accessKey}`, 'Accept-Version': 'v1' },
    allowedContentTypes: ['application/json'],
    timeoutMs: 5_000,
    maxBytes: 64 * 1024,
  });
}
