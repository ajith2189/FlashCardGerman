/**
 * Listening drill: example sentences of the user's own words that have a human recording of exactly that sentence.
 * There is no speech synthesis; a sentence without a recording is not asked.
 */
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { ListeningDrill, PracticeQuery } from '@gvs/shared';
import type { Db } from '../../../db/client.js';
import {
  deck,
  mediaAsset,
  note,
  noteExample,
  tatoebaAudio,
  tatoebaSentence,
} from '../../../db/schema.js';
import { classifyLicence } from '../../media/licence.js';
import { loadHistory, requireOwnDeck } from './history.js';
import { pickRound, priority } from './select.js';

const MISSING_SHOWN = 8;
const nfc = (s: string) => s.normalize('NFC').trim();

/** The recording says exactly this sentence. A stored text that differs in any character disqualifies it. */
export const isExactRecording = (sentence: string, exactText: string | null) =>
  exactText === null || nfc(exactText) === nfc(sentence);

export function createListeningService(db: Db) {
  return {
    async drill(
      userId: string,
      query: PracticeQuery,
      random: () => number = Math.random,
      now = new Date(),
    ): Promise<ListeningDrill> {
      await requireOwnDeck(db, userId, query.deckId);
      const [rows, history] = await Promise.all([
        db
          .select({
            exampleId: noteExample.id,
            noteId: note.id,
            german: noteExample.german,
            english: noteExample.english,
            sentenceAuthor: noteExample.author,
            sentenceLicence: noteExample.licence,
            source: noteExample.source,
            sourceId: noteExample.sourceId,
            word: sql<string>`concat_ws(' ', ${note.article}, ${note.german})`,
            asset: mediaAsset,
          })
          .from(noteExample)
          .innerJoin(note, eq(note.id, noteExample.noteId))
          .innerJoin(deck, eq(deck.id, note.deckId))
          .leftJoin(
            mediaAsset,
            and(
              eq(mediaAsset.id, noteExample.audioAssetId),
              eq(mediaAsset.type, 'audio'),
              eq(mediaAsset.aiGenerated, false),
              // Without a stored file there is nothing to play.
              sql`${mediaAsset.storedPath} is not null`,
              or(isNull(mediaAsset.ownerId), eq(mediaAsset.ownerId, userId)),
            ),
          )
          .where(
            and(
              eq(note.ownerId, userId),
              isNull(note.deletedAt),
              isNull(deck.deletedAt),
              ...(query.deckId ? [eq(note.deckId, query.deckId)] : []),
            ),
          ),
        loadHistory(db, userId, ['listening']),
      ]);

      const recorded = new Map<string, (typeof rows)[number]>();
      const without: typeof rows = [];
      for (const r of rows)
        if (r.asset && isExactRecording(r.german, r.asset.exactText)) {
          // The same sentence under two words is asked once.
          if (!recorded.has(nfc(r.german))) recorded.set(nfc(r.german), r);
        } else without.push(r);

      const playable = [...recorded.values()];
      const round = pickRound(
        playable,
        (r) => priority(history.get(r.noteId), now),
        query.limit,
        random,
      );
      return {
        items: round.map((r) => ({
          exampleId: r.exampleId,
          noteId: r.noteId,
          word: r.word,
          german: r.german,
          english: r.english,
          sentenceAuthor: r.sentenceAuthor,
          sentenceLicence: r.sentenceLicence,
          audioAssetId: r.asset!.id,
          recording: {
            author: r.asset!.author,
            licence: r.asset!.licence,
            licenceUrl: r.asset!.licenceUrl,
            attribution: r.asset!.attribution,
            ncLicence: r.asset!.ncLicence,
          },
        })),
        sentences: rows.length,
        withRecording: rows.length - without.length,
        missing: await missing(without),
      };
    },
  };

  /** Words worth a look for a recording. Tatoeba's own index says for which sentences one exists. */
  async function missing(
    rows: {
      noteId: string;
      word: string;
      source: string;
      sourceId: string | null;
      german: string;
    }[],
  ): Promise<ListeningDrill['missing']> {
    const tatoebaId = (r: (typeof rows)[number]) =>
      r.source === 'tatoeba' && /^\d{1,9}$/.test(r.sourceId ?? '') ? Number(r.sourceId) : null;
    const ids = [...new Set(rows.map(tatoebaId).filter((v): v is number => v !== null))];
    const known = new Map<number, string>();
    if (ids.length > 0) {
      const found = await db
        .select({
          id: tatoebaSentence.id,
          text: tatoebaSentence.text,
          licence: tatoebaAudio.licence,
        })
        .from(tatoebaAudio)
        .innerJoin(tatoebaSentence, eq(tatoebaSentence.id, tatoebaAudio.sentenceId))
        .where(inArray(tatoebaAudio.sentenceId, ids));
      for (const f of found) if (classifyLicence(f.licence)) known.set(f.id, f.text);
    }
    const words = new Map<string, ListeningDrill['missing'][number]>();
    for (const r of rows) {
      const id = tatoebaId(r);
      const recordingKnown =
        (id !== null && known.get(id) === r.german.trim()) ||
        (words.get(r.noteId)?.recordingKnown ?? false);
      words.set(r.noteId, { noteId: r.noteId, word: r.word, recordingKnown });
    }
    return [...words.values()]
      .sort((a, b) => Number(b.recordingKnown) - Number(a.recordingKnown))
      .slice(0, MISSING_SHOWN);
  }
}
