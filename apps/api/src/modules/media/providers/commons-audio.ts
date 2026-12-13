import type { AudioProvider } from '@gvs/shared';
import type { SafeFetch } from '../../../security/safe-fetch.js';
import { classifyLicence, isHttps, stripHtml } from '../licence.js';
import type { RichAudioCandidate } from '../types.js';
import { downloadAudio } from './util.js';

const API = 'https://commons.wikimedia.org/w/api.php';
const FILE_HOSTS = ['upload.wikimedia.org'];
/** Commons pronunciation naming: De-<word>.ogg, with Austrian / Swiss variants. Exact names only. */
const PREFIXES = ['De-', 'De-at-', 'De-ch-'];

interface Meta {
  value?: string;
}
interface PageInfo {
  title?: string;
  missing?: boolean;
  imageinfo?: {
    url?: string;
    mime?: string;
    descriptionurl?: string;
    extmetadata?: Record<string, Meta | undefined>;
  }[];
  videoinfo?: { derivatives?: { src?: string; type?: string; transcodekey?: string }[] }[];
}

export function parseCommonsAudio(
  json: { query?: { pages?: PageInfo[] } },
  text: string,
): RichAudioCandidate[] {
  const wanted = new Set(PREFIXES.map((p) => `File:${p}${text}.ogg`));
  const out: RichAudioCandidate[] = [];
  for (const page of json.query?.pages ?? []) {
    // exact filename only (the API normalises the first letter, nothing else)
    if (page.missing || !page.title || !wanted.has(page.title)) continue;
    const info = page.imageinfo?.[0];
    if (!info) continue;
    const meta = info.extmetadata ?? {};
    if (stripHtml(meta.Restrictions?.value)) continue;
    const lic = classifyLicence(meta.LicenseShortName?.value, meta.LicenseUrl?.value);
    if (!lic) continue;
    const artist = stripHtml(meta.Artist?.value) || null;
    const mp3 = page.videoinfo?.[0]?.derivatives?.find(
      (d) => d.type?.startsWith('audio/mpeg') || d.transcodekey === 'mp3',
    );
    const mp3Url = mp3?.src ? new URL(mp3.src, 'https://upload.wikimedia.org').toString() : null;
    const url = mp3Url ?? info.url;
    if (!isHttps(url) || new URL(url).hostname !== 'upload.wikimedia.org') continue;
    const fileName = page.title.slice('File:'.length);
    out.push({
      candidateId: '',
      provider: 'wikimedia-commons',
      providerRef: page.title,
      exactText: text,
      language: 'de',
      mime: mp3Url ? 'audio/mpeg' : 'audio/ogg',
      author: artist,
      licence: lic.licence,
      licenceUrl: lic.licenceUrl,
      attribution: `"${fileName}" by ${artist ?? 'unknown author'}, ${lic.licence}, via Wikimedia Commons`,
      ncLicence: lic.nc,
      previewUrl: '',
      cachingAllowed: true,
      source: { url, needsConversion: !mp3Url },
    });
  }
  return out;
}

export function createCommonsAudioProvider(deps: { safeFetch: SafeFetch }): AudioProvider {
  return {
    id: 'wikimedia-commons',
    async search({ text, kind, signal }) {
      const word = text.trim();
      // Commons has word pronunciations only; a sentence never matches a "De-<word>.ogg" file.
      if (kind !== 'word' || !word || word.length > 80 || /[#<>[\]|{}/\\:_]/.test(word)) return [];
      const params = new URLSearchParams({
        action: 'query',
        format: 'json',
        formatversion: '2',
        titles: PREFIXES.map((p) => `File:${p}${word}.ogg`).join('|'),
        prop: 'imageinfo|videoinfo',
        iiprop: 'url|mime|extmetadata',
        viprop: 'derivatives',
      });
      const res = await deps.safeFetch(`${API}?${params}`, {
        allowedHosts: ['commons.wikimedia.org'],
        allowedContentTypes: ['application/json'],
        signal: signal as AbortSignal | undefined,
      });
      return parseCommonsAudio(res.json(), word);
    },
    fetchAudio: (c, signal) => downloadAudio(deps.safeFetch, c, FILE_HOSTS, signal),
  };
}
