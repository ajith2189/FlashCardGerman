# Worklog: cards (Wave 4)

Branch `feat/cards`, databases `app_test_cards` and `app_e2e_cards`, ports 3208/5288. No shared file was edited; the changes needed are in the last section.

## What was built

- **Typing mode** (`lib/study/typing.ts`, `features/study/typing.tsx`): a field below the question on English → German and gap cards. Verdicts: correct, right word with a wrong or missing article, small spelling mistake, other word; for gap cards also "right word, other form". The differences are struck through or underlined, not only coloured. A rating is marked "Suggested" and never sent by itself. The result goes to `POST /api/boosters/results`.
- **Gap cards** (`modules/boosters/cards/cloze.ts`, word page): options per example with gap or reason, create, soft delete. Study front and back, also offline.
- **Difficult words** (`/leeches`, word page): memory hook (own text or AI suggestion), split, pause, links to picture and gap cards. The hook is shown on the back of the study card.
- **Shadowing** (`features/boosters/cards/shadowing.tsx`, `use-recorder.ts`, `lib/study/recordings.ts`): on the word page and folded away on the back of the study card, only next to a human recording.
- **Separable verbs**: both parts are marked in the examples on the study card, with a line that names the verb. **Verb forms** on the word page.
- The search for a word in a sentence is one set of pure functions in `packages/shared/src/schemas/boosters/cards.ts`, used by the API and by the study screen.

## Decisions

1. **Gaps are strict, marks are lenient.** A gap needs the word itself or a form from the note or the dictionary. Marking may also recognise a regular ending of a known stem ("rufe" next to "ruft an"), because the word is already in the sentence. A joined form ("anruft") counts as known when "ruft an" is.
2. **The particle must end its clause** and have a finite form of the same verb before it, without a comma in between. So "Ich denke an dich" is not marked; a separated verb around a comma list is not marked either.
3. **Capital letters** separate "essen" and "das Essen", except for the first word of a sentence, where they cannot. "Essen ist gesund." therefore counts for the verb "essen".
4. **Dictionary entries** are matched by exact spelling and article, so "das Band" gets no forms of "die Band".
5. **Verb table:** the importer merges the tags of equal forms ("geht" = er and ihr). A form is entered only where its tags leave one reading. Everything else is "not listed".
6. **A note row is locked** while a gap card is made: one card per sentence, no variant twice. `variant` is the lowest free number.
7. **AI suggestion:** word and meaning are sent as JSON data. The client says whether the saved text is an unchanged suggestion (`source: 'ai'`).
8. **Split:** nothing but deck and tags is taken from the original. The form offers one word per meaning separated by ";".
9. **Memory hook display** follows the switch "Help with difficult words"; the text stays stored.
10. **While an answer is typed, a tap on the card focuses the field** instead of revealing the answer. "Show answer" skips typing.
11. **Rating keys** now call `preventDefault`: otherwise the key "3" was typed into the field of the next card.
12. **Kept recordings** are in one IndexedDB per user (`gvs-recordings-<id>`), as bytes. They are deleted when the service worker announces that nobody is signed in, which includes an expired session, and when another user opens the exercise. A recording stops after 30 seconds and when the page is hidden.
13. **Headers:** `deploy/Caddyfile` already allows `microphone=(self)` and `media-src 'self' blob:`. The API serves no pages. No change is needed.

## Tests

| Check                                              | Result                                                                                 |
| -------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `pnpm typecheck`, `pnpm lint`, `pnpm format:check` | pass                                                                                   |
| Web unit tests, all                                | 148 pass                                                                               |
| Shared tests                                       | 15 pass                                                                                |
| API tests of this stream                           | 47 pass (31 unit, 16 with database and foreign ids)                                    |
| API tests, all                                     | 401 pass, 5 fail: 1 announced contract test, 4 in `test/sync/pull.test.ts` (see below) |
| Browser tests `boosters/cards`, `study`, `offline` | 11 pass on `chromium`, 11 pass on `ipad-webkit`                                        |

**The four sync failures come from the shared Postgres server.** The sync cursor uses `pg_snapshot_xmin`, which counts open transactions of all databases on the server. With a writing transaction held open in another database, exactly these four tests fail; without it all 10 in the file pass (tried before and after). In normal use this only means that some rows are sent twice.

**Tests that were shown to fail** when the code is broken: the note lock, the owner filters (cloze, leeches), "only gap cards can be deleted", the split transaction, releasing the microphone, the AI label, the feature switches, shortcuts while typing, the key that leaks into the next card, and deleting recordings at sign-out.

Shared-file change 2 below was applied for a trial and passed the sign-out browser test without the in-folder mechanism; it was then reverted.

Playwright's WebKit has no `MediaRecorder` and no `getUserMedia`. There, a stand-in delivers the recorded file; storing, playing and deleting are real. Chromium records a tone with its real recorder.

## Open issues

- **Not tested on a real iPad:** the on-screen keyboard (imitated with a changed `visualViewport`), microphone permission and playback in Safari. Recording itself has therefore never run in any WebKit.
- **"wir" and "sie" in the present tense are usually "not listed"** for verbs that are not separable: the lexicon importer drops forms that equal the infinitive (change 4 below).
- The table logic was tested with small fixtures, not with a full dictionary import.
- A leech stays on the list for good, because nothing clears `card.is_leech` (study decision 6).
- A typed result is lost when there is no connection. It is a practice statistic only.
- Split words start without examples and pictures.

## Changes needed in shared files

1. `apps/api/test/contracts.test.ts`: delete `['get', '/api/boosters/cloze'],`. The route is implemented and answers 400 without `noteId`. **Until then the full API test run has this one failure.**
2. `apps/web/src/lib/offline/session.ts`: delete own recordings also on pages that the service worker does not control (first visit, browsers without a worker):

   ```ts
   import { deleteRecordings, deleteRecordingsExcept } from '../study/recordings';
   // purgeUser, first line:
   await deleteRecordings(userId);
   // purgeOtherUsers, first line:
   await deleteRecordingsExcept(userId);
   ```

3. `apps/web/src/features/decks/note-page.tsx`: mark separable verbs in the examples of the word page.

   ```tsx
   import { GermanSentence, SeparableLegend } from '@/features/boosters/cards/german-sentence';
   const highlight = settings.data?.separableHighlight ?? false;
   // instead of <p lang="de">{e.german}</p>:
   <p lang="de">
     <GermanSentence text={e.german} word={n} highlight={highlight} />
   </p>
   // after the </ul>:
   <SeparableLegend sentences={n.examples.map((e) => e.german)} word={n} highlight={highlight} />
   ```

4. Optional, `apps/api/src/modules/lexicon/kaikki.ts` (then import the dictionary again): keep forms that equal the lemma when they have a person tag. In the `formMap` loop:

   ```ts
   const personal = f.tags.some((t) => PERSON_TAGS.has(t));
   if (
     !norm ||
     (norm === normalizeLemma(lemma) && !personal) ||
     formMap.size >= MAX_FORMS_PER_ENTRY
   )
     continue;
   ```

   The lookup by form is only used when no lemma matches, so it is not affected.
