import type { AudioProvider } from '@gvs/shared';
import type { SafeFetch } from '../../../security/safe-fetch.js';
import { isHttps } from '../licence.js';
import type { RichAudioCandidate } from '../types.js';
import { downloadAudio } from './util.js';

interface ForvoItem {
  id?: number;
  word?: string;
  username?: string;
  pathmp3?: string;
}

/** Forvo recordings are CC BY-NC-SA 3.0, but Forvo's terms forbid storing them: cachingAllowed is false. */
export function parseForvo(json: { items?: ForvoItem[] }, text: string): RichAudioCandidate[] {
  const out: RichAudioCandidate[] = [];
  for (const it of json.items ?? []) {
    if (it.word !== text || !isHttps(it.pathmp3) || !it.username) continue;
    out.push({
      candidateId: '',
      provider: 'forvo',
      providerRef: `forvo:${it.id}`,
      exactText: text,
      language: 'de',
      mime: 'audio/mpeg',
      author: it.username,
      licence: 'CC BY-NC-SA 3.0',
      licenceUrl: 'https://creativecommons.org/licenses/by-nc-sa/3.0/',
      attribution: `Pronunciation by ${it.username} on Forvo, CC BY-NC-SA 3.0`,
      ncLicence: true,
      previewUrl: '',
      cachingAllowed: false,
      source: { url: it.pathmp3, needsConversion: false },
    });
  }
  return out;
}

/** Only created when FORVO_API_KEY is configured. */
export function createForvoProvider(deps: { safeFetch: SafeFetch; apiKey: string }): AudioProvider {
  return {
    id: 'forvo',
    async search({ text, kind, signal }) {
      const word = text.trim();
      if (kind !== 'word' || !word) return [];
      const url =
        `https://apifree.forvo.com/key/${encodeURIComponent(deps.apiKey)}/format/json/action/word-pronunciations` +
        `/word/${encodeURIComponent(word)}/language/de/order/rate-desc`;
      const res = await deps.safeFetch(url, {
        allowedHosts: ['apifree.forvo.com'],
        allowedContentTypes: ['application/json'],
        signal: signal as AbortSignal | undefined,
      });
      return parseForvo(res.json(), word);
    },
    fetchAudio: (c, signal) => downloadAudio(deps.safeFetch, c, ['*.forvo.com'], signal),
  };
}
