import type { ImageProvider } from '@gvs/shared';
import type { SafeFetch } from '../../../security/safe-fetch.js';
import { classifyLicence, isHttps } from '../licence.js';
import type { RichImageCandidate } from '../types.js';

interface Result {
  id?: string;
  title?: string;
  url?: string;
  thumbnail?: string;
  creator?: string | null;
  creator_url?: string | null;
  license?: string;
  license_version?: string | null;
  license_url?: string | null;
  attribution?: string | null;
  foreign_landing_url?: string;
  width?: number | null;
  height?: number | null;
}

function licenceName(r: Result): string {
  const l = (r.license ?? '').toLowerCase();
  if (l === 'cc0') return 'CC0 1.0';
  if (l === 'pdm') return 'Public domain';
  return `CC ${l.toUpperCase()}${r.license_version ? ` ${r.license_version}` : ''}`;
}

export function parseOpenverse(json: { results?: Result[] }): RichImageCandidate[] {
  const out: RichImageCandidate[] = [];
  for (const r of json.results ?? []) {
    const lic = classifyLicence(licenceName(r), r.license_url);
    const creator = r.creator?.trim();
    if (!r.id || !lic || lic.nc || !creator) continue;
    const thumb = r.thumbnail ?? r.url;
    if (!isHttps(r.url) || !isHttps(thumb) || !isHttps(r.foreign_landing_url)) continue;
    out.push({
      candidateId: '',
      provider: 'openverse',
      providerRef: r.id,
      thumbUrl: thumb,
      fullUrl: r.url,
      hotlinkOnly: false,
      width: r.width ?? null,
      height: r.height ?? null,
      altText: r.title?.trim() || null,
      author: creator,
      authorUrl: isHttps(r.creator_url) ? r.creator_url : null,
      sourceUrl: r.foreign_landing_url,
      licence: lic.licence,
      attribution:
        r.attribution?.trim() ||
        `"${r.title ?? 'Image'}" by ${creator}, ${lic.licence}, via Openverse`,
      cachingAllowed: true,
      source: { licenceUrl: lic.licenceUrl, downloadLocation: null },
    });
  }
  return out;
}

export function createOpenverseProvider(deps: { safeFetch: SafeFetch }): ImageProvider {
  return {
    id: 'openverse',
    async search({ q, page, signal }) {
      const params = new URLSearchParams({
        q,
        page: String(page),
        page_size: '12',
        license: 'by,by-sa,cc0,pdm',
        mature: 'false',
      });
      const res = await deps.safeFetch(`https://api.openverse.org/v1/images/?${params}`, {
        allowedHosts: ['api.openverse.org'],
        allowedContentTypes: ['application/json'],
        signal: signal as AbortSignal | undefined,
      });
      return parseOpenverse(res.json());
    },
  };
}
