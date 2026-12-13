import type { ImageProvider } from '@gvs/shared';
import type { SafeFetch } from '../../../security/safe-fetch.js';
import { classifyLicence, isHttps, stripHtml } from '../licence.js';
import type { RichImageCandidate } from '../types.js';

const API = 'https://commons.wikimedia.org/w/api.php';
export const COMMONS_PAGE_SIZE = 12;
const IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

interface Meta {
  value?: string;
}
interface Page {
  title?: string;
  index?: number;
  imageinfo?: {
    url?: string;
    thumburl?: string;
    width?: number;
    height?: number;
    mime?: string;
    descriptionurl?: string;
    extmetadata?: Record<string, Meta | undefined>;
  }[];
}

export function parseCommonsImages(json: { query?: { pages?: Page[] } }): RichImageCandidate[] {
  const pages = [...(json.query?.pages ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const out: RichImageCandidate[] = [];
  for (const p of pages) {
    const info = p.imageinfo?.[0];
    if (!p.title || !info || !IMAGE_MIME.has(info.mime ?? '')) continue;
    const meta = info.extmetadata ?? {};
    if (stripHtml(meta.Restrictions?.value)) continue;
    const lic = classifyLicence(meta.LicenseShortName?.value, meta.LicenseUrl?.value);
    // NC images are not offered: the candidate has no tag to show it, and images are one per note.
    if (!lic || lic.nc) continue;
    const author = stripHtml(meta.Artist?.value);
    if (!author) continue;
    const thumb = info.thumburl ?? info.url;
    const full = info.url;
    if (!isHttps(thumb) || !isHttps(full) || !isHttps(info.descriptionurl)) continue;
    const title = p.title.replace(/^File:/, '');
    out.push({
      candidateId: '',
      provider: 'wikimedia-commons',
      providerRef: p.title,
      thumbUrl: thumb,
      fullUrl: thumb, // standard-width thumbnail: Wikimedia asks for standard sizes, not the original
      hotlinkOnly: false,
      width: info.width ?? null,
      height: info.height ?? null,
      altText: stripHtml(meta.ImageDescription?.value).slice(0, 300) || null,
      author,
      authorUrl: null,
      sourceUrl: info.descriptionurl,
      licence: lic.licence,
      attribution: `"${title}" by ${author}, ${lic.licence}, via Wikimedia Commons`,
      cachingAllowed: true,
      source: { licenceUrl: lic.licenceUrl, downloadLocation: null },
    });
  }
  return out;
}

export function createCommonsImageProvider(deps: { safeFetch: SafeFetch }): ImageProvider {
  return {
    id: 'wikimedia-commons',
    async search({ q, page, signal }) {
      const params = new URLSearchParams({
        action: 'query',
        format: 'json',
        formatversion: '2',
        generator: 'search',
        gsrnamespace: '6',
        gsrsearch: `${q} filetype:bitmap`,
        gsrlimit: String(COMMONS_PAGE_SIZE),
        gsroffset: String((page - 1) * COMMONS_PAGE_SIZE),
        prop: 'imageinfo',
        iiprop: 'url|mime|size|extmetadata',
        iiurlwidth: '500',
      });
      const res = await deps.safeFetch(`${API}?${params}`, {
        allowedHosts: ['commons.wikimedia.org'],
        allowedContentTypes: ['application/json'],
        signal: signal as AbortSignal | undefined,
      });
      return parseCommonsImages(res.json());
    },
  };
}
