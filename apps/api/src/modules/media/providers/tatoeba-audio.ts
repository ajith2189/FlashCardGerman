import { eq } from 'drizzle-orm';
import type { AudioProvider } from '@gvs/shared';
import type { Db } from '../../../db/client.js';
import { tatoebaAudio, tatoebaSentence } from '../../../db/schema.js';
import type { SafeFetch } from '../../../security/safe-fetch.js';
import { classifyLicence } from '../licence.js';
import type { RichAudioCandidate } from '../types.js';
import { downloadAudio } from './util.js';

/**
 * Tatoeba recordings, read from the imported tatoeba_audio table and joined to the sentence.
 * Offered ONLY when the sentence text is exactly the requested text, and only with a recognised licence
 * (rows with an empty licence are never offered, even if one slipped into the table).
 */
export function createTatoebaAudioProvider(deps: { db: Db; safeFetch: SafeFetch }): AudioProvider {
  return {
    id: 'tatoeba',
    async search({ text, kind }) {
      const exact = text.trim();
      if (kind !== 'sentence' || !exact) return [];
      const rows = await deps.db
        .select({
          audioId: tatoebaAudio.id,
          author: tatoebaAudio.author,
          licence: tatoebaAudio.licence,
          nc: tatoebaAudio.ncLicence,
          sentenceId: tatoebaSentence.id,
          sentence: tatoebaSentence.text,
        })
        .from(tatoebaAudio)
        .innerJoin(tatoebaSentence, eq(tatoebaAudio.sentenceId, tatoebaSentence.id))
        .where(eq(tatoebaSentence.text, exact))
        .orderBy(tatoebaAudio.id);
      const out: RichAudioCandidate[] = [];
      for (const r of rows) {
        if (r.sentence !== exact) continue;
        const lic = classifyLicence(r.licence);
        if (!lic) continue;
        const author = r.author.trim() || null;
        out.push({
          candidateId: '',
          provider: 'tatoeba',
          providerRef: `audio:${r.audioId}`,
          exactText: r.sentence,
          language: 'de',
          mime: 'audio/mpeg',
          author,
          licence: lic.licence,
          licenceUrl: lic.licenceUrl,
          attribution: `Audio by ${author ?? 'unknown speaker'}, ${lic.licence}, Tatoeba sentence #${r.sentenceId}`,
          ncLicence: lic.nc || r.nc,
          previewUrl: '',
          cachingAllowed: true,
          source: {
            url: `https://tatoeba.org/audio/download/${r.audioId}`,
            needsConversion: false,
          },
        });
      }
      return out;
    },
    fetchAudio: (c, signal) => downloadAudio(deps.safeFetch, c, ['tatoeba.org'], signal),
  };
}
