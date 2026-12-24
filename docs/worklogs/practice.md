# Worklog: practice (Wave 4)

Branch `feat/practice`. Boosters 1 (article trainer), 9 (confusable pairs), 10 (listening drill) and the practice hub.
No shared file was edited and no dependency was added.

## What was built

| Endpoint                                      | Purpose                                                                                   |
| --------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `GET /api/boosters/article-quiz?deckId&limit` | Own nouns with a certain article, weak and rarely practised first; nouns left out and why |
| `GET /api/boosters/gender-mastery`            | Shares per article and overall from `booster_result`, nouns most often wrong              |
| `GET /api/boosters/listening?deckId&limit`    | Example sentences with a recording of exactly that sentence; words that have none         |
| `GET /api/boosters/confusables?limit`         | Pairs with reasons, the user's note, hidden pairs                                         |
| `PUT /api/boosters/confusables`               | Contrast note, hide, restore                                                              |

Web: `/practice` (hub and article mastery), `/practice/articles`, `/practice/listening`, `/practice/confusables`,
`/practice/confusables/quiz` ("which one fits?"). `MediaPanel` has an optional `examples` prop: a recording can be
searched and attached for each example sentence.

## Decisions

1. **Certain article.** A noun is asked if the dictionary has this article for it, or if the dictionary does not know the
   word and the article does not come from the AI. Left out, with the reason shown: no article, AI only, the dictionary
   gives another article, the dictionary entry names several genders.
2. **Two genders.** Another article is accepted when the user's other note or the dictionary gives it for the same English
   meaning. With another meaning (der See / die See) it is wrong, and the other word is explained after the answer.
   Meanings are compared as text, so "yogurt" and "yoghurt" count as different.
3. **Only first tries are recorded.** Repeating missed items a minute later would inflate the figures. The UI says so.
4. **Minimum data:** 10 answers per article, 20 overall. Words with three right answers in a row leave "most often wrong".
5. **Choice of items:** three quarters by weakness, one quarter random. Suspended words are included.
6. **Results** are written to `localStorage` per user before sending, sent in batches, retried with backoff and on the
   `online` event, and removed only when confirmed. A refused answer (deleted word) does not hold up the others.
7. **Similar spellings:** words are compared only if they share a form with up to two letters deleted. One letter may differ,
   or two from six letters on with the same first letter. Lehrer/Lehrerin is excluded. Results were checked against a full
   comparison. The same word in two decks counts as one.
8. **Speed, measured once here with 5,000 words:** detection 0.26 s for word-like data, 1.2 s for an artificial list of
   near-identical words. The whole request took about 1 s for a list with 78,000 similar pairs. It is computed on every request.
9. `false-friends.ts` is a hand-written list of 27 words. It is worth a review by the owner.
10. The slow button plays at 70 % of `audioRate`, at least 0.5.

## Tests

- API: 32 tests in `test/boosters/practice`. Web: 26 for practice, 1 for the media panel. All 136 web tests pass.
- e2e: 3 scenarios, on `chromium` and `ipad-webkit`, with layout checks for phone and iPad.
- 14 deliberate breakages (ownership filters, exact recording, switched-off drills, lost results, ...): 12 were caught at
  once. The two others were `user_id` filters on `booster_result`; a test was added and both are now caught.
- A web test found a real bug during development: the answer was visible before the choice. Fixed.

## Open issues

- Not checked: a real iPad, a screen reader, real dictionary and Tatoeba data, a live recording search. The e2e recording is a
  silent file inserted into the database; the test proves that the file is requested, not that it can be heard.
- The drills need a connection to load. Answers survive a lost connection, but a round cannot be started offline.
- A noun whose AI article the user confirmed stays left out until the dictionary knows it (see change 4).
- Numbers in a sentence must be typed as digits (the UI says so).

## Changes needed in shared files (not applied)

1. **`apps/api/test/contracts.test.ts`** (required, fails otherwise): remove `['get', '/api/boosters/article-quiz'],`.
2. **`apps/web/src/features/decks/note-page.tsx`** (required, otherwise no recording can be attached to a sentence there and
   the hints of the listening drill lead nowhere; typechecked with this change):
   `<MediaPanel noteId={n.id} german={n.german} english={n.english} examples={n.examples} />`
3. **`apps/web/src/features/add/add-page.tsx`** (recommended):
   `<MediaPanel noteId={saved.id} german={saved.german} english={saved.english} examples={saved.examples} />`
   `saved` is not refreshed after attaching, so "Has a recording" appears there only on the word page.
4. **`apps/api/src/services/notes.ts`**, `update`, in `.set({ ... })` (recommended): an article changed by the user is no longer
   an AI article.

   ```ts
   ...(patch.article !== undefined && patch.article !== current.article && {
     fieldMeta: {
       ...current.fieldMeta,
       article: { source: 'user', confidence: 1, warnings: [], reference: null },
     },
   }),
   ```

   To decide: should ticking "I checked this article" on the Add page also store `source: 'user'`? Then such nouns are asked.

5. **`apps/web/src/lib/offline/index.ts`**, `forgetLocalUser` (recommended): after an account deletion, remove the
   `localStorage` keys that start with `gvs.practice-result.<userId>.` (unsent answers).
