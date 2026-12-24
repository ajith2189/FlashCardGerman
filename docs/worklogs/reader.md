# Worklog: reader (Wave 4, boosters 4 and 7)

Branch `feat/reader`, test DB `app_test_reader`, e2e DB `app_e2e_reader`, ports 3209/5289. No shared file was edited.

## What was built

### API (`apps/api/src/modules/boosters/reader/`)

- `POST /api/boosters/reader/analyse` `{text}` (max 20,000 characters): sentences and words as offsets into the text, plus one list of distinct words with their dictionary candidates. Status per word: `known`, `unknown`, `ambiguous`, `missing`.
- `POST /api/boosters/reader/entries` `{entryIds}` (max 12): facts, source, licence and a card draft for exactly the entries the user picked. `/api/generation/preview` cannot do this: it always takes the first entry ("Essen" for "essen").
- `POST /api/boosters/reader/translate` `{sentence}`: AI proposal for the English translation, through the existing AI service, only on request.
- `GET /api/boosters/families?noteId=` or `?lemma=` or `?entryId=`: related words and compound parts.
- `text.ts` (pure): own sentence splitter (`Intl.Segmenter` ends a sentence after "z. B." and "am 3." when a capital follows). Handles abbreviations, ordinals, quotes, wrapped lines, list numbers, links, hyphens, apostrophes, gender marks, decomposed umlauts.

### Web (`apps/web/src/features/boosters/reader/`)

- `/reader`: paste, marked text, word panel (side panel from 1024 px, otherwise a sheet above the tab bar), card form, list of new words, previous/next new word, "Do not mark very common words" (rank up to 500, only with a frequency list), Clear.
- Word family section on `/notes/:id` and in the word panel.

## Decisions

- **Ambiguity.** All readings are offered: lemma and inflected forms together ("weiß" is `weiß` and `wissen`). If several fit, none is preselected. Capitals make a reading unlikely, but it stays in the list. If only some readings are in the decks the word is "unclear". Once the user has picked a reading and saved it, that word counts as known until the text is analysed again.
- **Separated verbs.** Suggested only if the prefix ends its clause and the dictionary has the verb (not marked inseparable) or the form ("ruft an"). "Ich nehme dich mit nach Hause" is not recognised, on purpose: "mit" could be a preposition.
- **Known** means: the user's own, existing notes. Decks shared with the user do not count, and neither do phrases and sentences. `das Band` does not make `der Band` known.
- **Privacy.** The text is not stored. Database errors carry the query parameters (the user's words) and would be logged, so the analysis and translation replace them with an error that has only the code. The browser keeps the text in `sessionStorage`, per user; another user's text is removed when the reader opens.
- **Word families.** Candidates are generated and looked up by key, no scans. "Possibly related" unless an entry's gloss names the other word or the dictionary marks the prefix as separable. A split needs dictionary words only, a noun at the end and the same article as the compound's own entry; the word must be a dictionary entry itself.
- **Provenance.** A field the user changes becomes source `user`. An AI translation is stored as `fieldMeta['examples.0.english']` with source `ai`; the example itself has source `user`.
- Words in the text are real buttons with one tab stop and arrow keys. A line is 44 px high, but short words are narrower than 44 px (inline text); the list of new words has full-size buttons.

## Measurements

- 20,000 characters on the test fixtures: the test allows 2.5 s because the machine is shared.
- Synthetic dictionary with 400,000 entries, 1.6 million forms: 19,900 characters with 1,000 distinct words took 220 to 510 ms, word families 1 to 90 ms, all through existing indexes. The very first call right after the bulk load took 9.6 s; it did not happen again in a new process. Cause not examined, probably a cold disk cache.
- Browser, text with 4,260 words: script and layout of one "next word" step below 150 ms in WebKit. Painting a frame took up to 0.7 s on this loaded machine without a GPU.

## Tests

- API `apps/api/test/boosters/reader/`: 72. Web `reader.test.tsx`: 11. e2e `e2e/boosters/reader/reader.spec.ts`: 4 on each of `chromium` and `ipad-webkit`.
- Checked that they can fail: without the owner filter for known words 6 tests fail, without the owner check for `noteId` 1, without the article rule for compounds 1.

## Open issues

- Not tried with a real Wiktionary import, a real AI provider or a real iPad. With real data the related words will contain coincidences ("possibly related").
- Longer words that contain the word at the end (Haus → Krankenhaus) are not listed; this would need another index (see below).
- A sentence of more than 500 characters cannot be an example (schema limit); the card is then saved without it, and the form says so.
- `/api/generation/preview` stores its input in `generation_job` when AI is used. The reader sends it one single word, only when the user creates a card for a word that is not in the dictionary.
- The word page does not show `fieldMeta`, so the "AI" label of an accepted translation is stored but not visible there.

## Shared-file changes needed (not applied)

1. **`apps/api/test/contracts.test.ts`**: remove `['get', '/api/boosters/families'],` from the 501 list (it now answers 400 without a query).
2. **`apps/web/src/lib/auth.ts`**, `useLogout`: remove the reader's text on sign-out. Add `import { clearReader } from '@/features/boosters/reader/reader-store';` and call `clearReader();` at the start of `onSettled`. Until then the text stays in the tab until it is closed, cleared, or another user opens the reader.
3. Optional, for "words that end in …": a migration with `CREATE INDEX dictionary_entry_lemma_reverse_idx ON dictionary_entry (reverse(lemma_normalised) text_pattern_ops);`. Nothing uses it yet. No index is needed for what is built.
