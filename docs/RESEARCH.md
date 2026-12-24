# Research — German Vocabulary Studio

Phase 0 research, carried out on **2026-12-13** by five parallel research subagents. Every claim is checked against official documentation, package registries, live API calls or provider terms, and carries a source link. Versions change, so re-check them with `pnpm outdated` / the linked pages before each phase.

## Contents

1. [Executive summary](#executive-summary)
2. [Data sources and licences](#data-sources-and-licences)
3. [Frontend, PWA and iPad](#frontend-pwa-and-ipad)
4. [Backend, database, auth and FSRS](#backend-database-auth-and-fsrs)
5. [AI providers and import formats](#ai-providers-and-import-formats)
6. [Deployment, hosting and CI](#deployment-hosting-and-ci)

## Executive summary

| Area | Finding that shapes the design |
|---|---|
| Runtime | Node **26** is Active LTS (since 2026-10-28, EOL 2029-04-30). ts-fsrs 6, React Router 8, Vitest 5 and helmet 9 all need Node ≥22–24. |
| TypeScript | TypeScript **7** (native compiler) has no compiler API yet, and typescript-eslint 8 rejects it → pin **TS 6.0.x**. |
| ORM | **Drizzle**: no native engine binaries (good for arm64/Pi), easy raw SQL for statistics. v1 is still a release candidate → pin exactly. `prisma@latest` currently resolves to an 8.0 RC that mismatches `@prisma/client` 7.x. |
| Auth | **Better Auth 1.7** covers email/password, Postgres sessions, revoke-all and the admin role. Argon2id plugs in via `@node-rs/argon2` (prebuilt arm64). Invite codes are custom (a sign-up hook). Lucia and csurf are deprecated. |
| FSRS | **ts-fsrs 6.0.1** defaults to FSRS-7, with a new API (`newCard`, `preview`, `review`, `rollback`) and log replay (`Reschedule.replay`). Optimiser: `@open-spaced-repetition/binding` 0.6.3 (arm64 prebuilt, "public beta"; trains with ≥64 items). |
| Audio on iPad | Ogg plays only on iPadOS ≥18.4 → **serve MP3**: Commons provides MP3 transcodes, and Tatoeba audio is already MP3. |
| Tatoeba audio | 32,941 German recordings: **49.6 % have no licence (must be skipped)**, 11,262 are CC BY-NC 4.0, 5,334 are CC BY 4.0. |
| Wiktionary | The kaikki per-language "postprocessed" files are deprecated → stream-filter the raw English-Wiktionary dump (`lang_code=="de"`) and add the German-Wiktionary extract for gender, separability and conjugation tables. CC BY-SA 4.0 → attribution plus share-alike for exported content. |
| Images | Wikimedia Commons and Openverse images can be stored and cached. **Unsplash must be hotlinked** (no offline use) and requires download tracking and UTM-tagged credits. |
| Frequency / CEFR | Leipzig Corpora Collection is CC BY 4.0. **No openly licensed German CEFR word list exists** (the Goethe lists are copyrighted). |
| PWA on iOS | No Background Sync → sync in the foreground (on start, `online`, `visibilitychange`). Web Push works only after "Add to Home Screen". Installed PWAs are exempt from the 7-day storage eviction. |
| Gestures | `@use-gesture/react` is unmaintained (last release 2024-03) → hand-rolled Pointer Events hook. |
| PWA tooling | vite-plugin-pwa 2.0 (`injectManifest`, Workbox 7.4) supports Vite 8. |
| Hosting | Raspberry Pi 5 + NVMe + **Tailscale** (free for ≤6 users; real certificates for `*.ts.net`). The `postgres:18` image changed its data path to `/var/lib/postgresql`. Corepack is gone from Node ≥25 → install pnpm without corepack. |
| AI | `@google/genai` 3.9 (the old SDK is deprecated). Structured output accepts JSON Schema from `z.toJSONSchema()` but silently drops some keywords → always re-validate with Zod. **On the Gemini free tier, Google may use prompts to improve its products.** |
| Anki | Modern `.apkg` = zstd-compressed SQLite (`collection.anki21b`, schema 18) + protobuf/zstd media map. Readable with `yauzl` + `node:zlib` zstd + `node:sqlite` or `better-sqlite3`. |

---

## Data sources and licences

*Researched 2026-12-13. Every claim below was checked against the linked source on that date. Where I ran a live request (API call, file download, row count), the result is labelled "verified by request". Anything marked "estimate" is my own judgement, not a published figure.*

---

### Summary of recommendations

| Need | Recommended source | Licence | Architectural consequence |
|---|---|---|---|
| Lemma, POS, gender, plural, verb forms, comparative/superlative, IPA, audio filenames, form-of lemmatisation | **Wiktextract / kaikki.org raw JSONL**: English edition (English glosses) as the primary source, plus the German edition (dewiktionary) to enrich forms and gender | CC BY-SA 4.0 (plus GFDL) | Store a source URL per entry. Show a "Wiktionary contributors, CC BY-SA 4.0" credit. Any dictionary data you republish stays CC BY-SA (share-alike). |
| Word audio | **Wikimedia Commons** files named in wiktextract `sounds[]`. Licence fetched per file via `prop=imageinfo&iiprop=extmetadata`. | Set per file (usually CC BY-SA 3.0/4.0, some CC0/PD) | Store `licence`, `artist`, `descriptionurl` per audio row. Prefer the **MP3 transcode**, or download and self-host it. |
| Example sentences | **Tatoeba weekly exports** (`deu_sentences_detailed`, `deu-eng_links`) | Sentences: CC BY 2.0 FR. Audio: set per recording, **about half have no licence** | Store the sentence owner username. Import only audio that has a non-empty licence column. |
| Images | **Wikimedia Commons** (can be stored), with **Openverse** as an optional search aggregator. **Unsplash** only if hotlinking is acceptable. | Commons/Openverse: per-file CC. Unsplash: Unsplash licence plus API terms. | Unsplash requires hotlinking and download-event tracking, so you cannot self-host its images. |
| Word frequency | **Leipzig Corpora Collection** download corpora (e.g. `deu_news_2025_1M`) | **CC BY 4.0** | Counts are per word form, so run them through the wiktextract `form_of` map to get lemmas. Credit the Leipzig Corpora Collection. |
| CEFR A1/A2 tagging | **No openly licensed German CEFR list was found.** Goethe lists carry no open licence. GerVLPro is research-only. | n/a | Use frequency bands as a proxy, or let users tag levels themselves. Do not bundle Goethe lists. |
| Forvo | Not recommended | Paid. Caching is forbidden. | n/a |

---

### 1. Wiktextract / kaikki.org German data

#### 1.1 Which files

There are two extraction streams:

| | English-Wiktionary extraction (German entries, English glosses) | German-Wiktionary (dewiktionary) extraction (German glosses) |
|---|---|---|
| Raw download page | https://kaikki.org/dictionary/rawdata.html | https://kaikki.org/dewiktionary/rawdata.html |
| Recommended file | `https://kaikki.org/dictionary/raw-wiktextract-data.jsonl.gz` (all languages; filter `lang_code == "de"`) | `https://kaikki.org/dewiktionary/raw-wiktextract-data.jsonl.gz` (filter `lang_code == "de"`) |
| Size | **2.9 GB .gz / 24.8 GB uncompressed** (all languages) | **299.1 MB .gz / 2.9 GB uncompressed** |
| Dump date at time of research | enwiktionary dump 2026-10-01, extracted 2026-10-30 ([German page](https://kaikki.org/dictionary/German/index.html)) | dewiktionary dump 2026-12-01, extracted 2026-12-13 ([Deutsch page](https://kaikki.org/dewiktionary/Deutsch/index.html)) |
| German coverage | 634,188 German senses ([index](https://kaikki.org/dictionary/index.html)) | 3,248,340 "Deutsch" senses, a figure inflated by inflected-form entries ([index](https://kaikki.org/dewiktionary/index.html)) |
| Per-language convenience file | `kaikki.org-dictionary-German.jsonl` (1.0 GB), **DEPRECATED** | `kaikki.org-dictionary-Deutsch.jsonl` (3.2 GB), **DEPRECATED** |

* **The per-language "postprocessed" files are deprecated and scheduled for removal.** The maintainers' instruction is to download the raw file and filter on `lang_code` line by line. Quote: "There is no point in using the post-pro data, it is the same data as the raw data, except with irrelevant added bits" ([wiktextract issue #1178](https://github.com/tatuylonen/wiktextract/issues/1178)). Non-English editions should be downloaded from their own `rawdata.html` page (same issue, comment of 2025-09-28).
* **Update cadence:** "This data is updated regularly (usually at least once a week)" ([rawdata page](https://kaikki.org/dictionary/rawdata.html)). In practice the English edition lagged: in mid-December 2026 it still showed the 2026-10-01 dump. HTML regeneration "takes about a week currently" ([issue #1178](https://github.com/tatuylonen/wiktextract/issues/1178)).
* **Bulk audio:** `wiktionary-audios.tar` (20.4 GB, about 942,000 files) is offered but "not yet automatically updated". Filenames match the last URL component of `ogg_url`/`mp3_url` ([rawdata page](https://kaikki.org/dictionary/rawdata.html)). This bundle is not needed; fetch only the files you use.
* Schema documentation is in the wiktextract README: https://github.com/tatuylonen/wiktextract

#### 1.2 Schema fields that matter (verified by request against live entries)

Single-word JSONL is available at `https://kaikki.org/dictionary/German/meaning/B/Br/Brot.jsonl` (English edition) and `https://kaikki.org/dewiktionary/Deutsch/meaning/B/Br/Brot.jsonl` (German edition). These are useful for testing parsers. Fields observed in `Brot`, `gehen`, `ging`, `schön` and `anrufen`:

| Need | English edition (`/dictionary/`) | German edition (`/dewiktionary/`) |
|---|---|---|
| Lemma / POS | `word`, `pos` (`noun`, `verb`, `adj`, …), `lang_code: "de"` | `word`, `pos`, plus `pos_title` (German heading) |
| Gender | **No top-level gender.** It appears in `senses[].tags` (`"neuter"`), in `categories` (`"German neuter nouns"`) and in `head_templates[].expansion` (`"Brot n (strong, genitive Brotes or Brots, plural Brote …)"`). The template args hold it too (`"1": "n,(e)s"`). | **Top-level `tags: ["neuter"]`.** Each declension form also carries its `article` (`das`/`die`/`des`/`dem`), which is very convenient. |
| Plural | `forms[]` entry with `tags: ["plural"]` (head line), plus a declension table (`source: "declension"`, tags such as `nominative`, `plural`) | `forms[]` with `tags: ["nominative","plural"]`, `article: "die"` |
| Verb: 3sg present, Präteritum, Partizip II, auxiliary | Head line: `{"form":"geht","tags":["present","singular","third-person"]}`, `{"form":"ging","tags":["past"]}`, `{"form":"gegangen","tags":["participle","past"]}`, `{"form":"sein","tags":["auxiliary"]}`. Full table with `source: "conjugation"` and tags such as `preterite`, `subjunctive-ii`. Class appears as `{"form":"7 strong","tags":["class"]}`. | `{"form":"ging","tags":["past"],"pronouns":["ich"]}`, `{"form":"gegangen","tags":["participle-2","perfect"]}`, `{"form":"sein","tags":["auxiliary","perfect"]}`. Full table from `Flexion:` pages (`source: "Flexion:gehen"`), about 128–329 forms per verb. |
| Separable verbs | No explicit flag. Infer it from forms containing a space (`"ruft an"`, `"rief an"`) and from `infinitive-zu` = `anzurufen`. | Top-level `raw_tags: ["unregelmäßig, trennbar"]` (a raw German string that needs parsing). Forms are also split (`"rufe an"`). |
| Comparative / superlative | `{"form":"schöner","tags":["comparative"]}`, `{"form":"am schönsten","tags":["superlative"]}` | Same tags, plus `{"form":"schön","tags":["positive"]}` |
| IPA | `sounds[].ipa` (for example `/bʁoːt/`), sometimes with `note` or `tags` | `sounds[].ipa` (for example `[bʁoːt]`, phonetic brackets) |
| Audio | `sounds[].audio` (Commons filename, e.g. `De-Brot.ogg`), `ogg_url` (direct `upload.wikimedia.org/...` URL), `mp3_url` (`.../transcoded/4/47/De-Brot.ogg/De-Brot.ogg.mp3`), and `tags` for region (`Germany`, `Berlin`, `Austria`) | Same keys. Here `ogg_url` is a `Special:FilePath` redirect; `mp3_url` is a direct transcode URL. |
| Senses / glosses | `senses[].glosses` (English), `raw_glosses`, `tags`, `categories` | `senses[].glosses` (German definitions) and `senses[].examples` (quotations). English equivalents are in top-level `translations[]` filtered by `lang_code: "en"` with a `sense_index`. |
| Lemmatisation (`ging` → `gehen`) | A separate entry `word: "ging"` with `senses[].form_of: [{"word":"gehen"}]` and `tags` including `form-of`, `preterite` | A separate entry with top-level `tags: ["form-of"]` and `senses[].form_of: [{"word":"gehen"}]` |
| Other | `hyphenations`, `etymology_text`, `derived`, `related`, `hyponyms` | `hyphenations`, `synonyms`, `antonyms`, `expressions`, `proverbs` |

**Comparison and recommendation**

* **English edition:** use it as the primary source. It gives English glosses directly, which a German-for-English-speakers app needs, along with clean head-line summary forms (plural, genitive, Präteritum, Partizip II, auxiliary, comparative, superlative) and good audio coverage.
* **German edition:** use it as enrichment. It has more reliable gender (a top-level tag), articles attached to every declension form, a `trennbar` marker, fuller conjugation tables, more lemmas, and German example sentences. Its English is available only as unlinked translation lists.
* Merge the two on `(word, pos)`. Both editions point to the same Commons audio files (e.g. `De-Brot.ogg` appears in both).

**Caution about examples:** dewiktionary `senses[].examples` are often quotations from copyrighted books and newspapers, included under the quotation right (e.g. citations of Anna Seghers and Martina Hefter in the sampled entries). They are reasonable to show in a private app with their `ref`, but they are not clean CC BY-SA material for redistribution.

#### 1.3 Licence and attribution

* Wiktionary text is dual-licensed under **CC BY-SA 4.0 and GFDL** ([Wiktionary:Copyrights](https://en.wiktionary.org/wiki/Wiktionary:Copyrights)). Reusers may comply with either licence or both ([Wikimedia Terms of Use §7](https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use)). CC BY-SA is the practical choice.
* Under the Terms of Use, attribution may be given "through hyperlink (where possible) or URL to the article", "or URL to an alternative, stable online copy … or through a list of all authors". You must also "include a licensing notice stating which license the work is released under, along with either a hyperlink or URL to the text of the license", and "clearly indicate that the original work has been modified" ([Terms of Use §7](https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use)).
* The wiktextract code is MIT-licensed ([README](https://github.com/tatuylonen/wiktextract)). The extracted data inherits the Wiktionary licence. Kaikki asks for a citation of Ylonen (LREC 2022) in academic use, and says links to kaikki.org are appreciated ([German page](https://kaikki.org/dictionary/German/index.html)).
* **Implementation:** keep `source_edition` and `source_title` per lexeme so the UI can link to `https://en.wiktionary.org/wiki/<word>` (or de.wiktionary). Add a footer or about-page notice: "Dictionary data from Wiktionary contributors, CC BY-SA 4.0, modified; extracted with wiktextract/kaikki.org". Note that only Commons media carries per-file licences; Wiktionary text does not.

#### 1.4 Practical import notes (Raspberry Pi)

* The maintainers' guidance is to stream the file line by line (`jq`, Python `readline`). Memory use is then one line at a time ([issue #1178](https://github.com/tatuylonen/wiktextract/issues/1178)), e.g. `zcat raw-wiktextract-data.jsonl.gz | jq -c 'select(.lang_code=="de")'`.
* *Estimate:* the English full file (2.9 GB .gz, 24.8 GB raw) streams fine on a Pi, but gunzip plus JSON parsing will take a long time (tens of minutes to hours) and SD-card I/O is slow. Filter on a desktop or in CI, then ship a German-only gzip to the Pi. The deprecated German-only postprocessed file was 1.0 GB, which suggests the German subset is about 1 GB uncompressed.
* The dewiktionary file (299 MB .gz) is easy to stream on a Pi.
* Import only the fields you need (word, pos, gender, a small set of forms, IPA, up to 2 audio entries, glosses, form_of) into PostgreSQL. Build a `form → lemma` table from both the `form_of` entries and the `forms[]` arrays; this is what makes `ging → gehen` work.
* Skip `forms[]` rows tagged `table-tags` or `inflection-template`. They are metadata, not word forms (seen in English-edition `Brot` and `gehen`).

---

### 2. Wikimedia Commons (audio and images)

#### 2.1 Per-file licence and attribution API (verified by request)

```
GET https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2
    &titles=File:De-Brot.ogg|File:De-gehen2.ogg            (≤50 titles per request; 500 with apihighlimits)
    &prop=imageinfo|videoinfo
    &iiprop=url|mime|size|extmetadata
    &iiextmetadatafilter=LicenseShortName|LicenseUrl|Artist|Credit|AttributionRequired|UsageTerms|Copyrighted|Restrictions
    &viprop=derivatives
```

The live result for `De-Brot.ogg`: `LicenseShortName: "CC BY-SA 3.0"`, `LicenseUrl: https://creativecommons.org/licenses/by-sa/3.0`, `Artist:` an HTML link to `User:Kampy`, `AttributionRequired: "true"`, `mime: application/ogg`, `duration: 0.67`, `descriptionurl: https://commons.wikimedia.org/wiki/File:De-Brot.ogg`. `videoinfo.derivatives` lists the transcode `…/transcoded/4/47/De-Brot.ogg/De-Brot.ogg.mp3` (`audio/mpeg`). The `titles` limit of 50, or 500 with high limits, comes from [`action=paraminfo`](https://commons.wikimedia.org/w/api.php?action=paraminfo&modules=query).

* `Artist` and `Credit` are **HTML**. Sanitise or strip tags before storing.
* `imageinfo.url` now carries `?utm_source=commons.wikimedia.org&utm_campaign=imageinfo…` tracking parameters (observed live).
* Credit format: Commons recommends TASL (Title, Author, Source, Licence); see [Commons:Credit line](https://commons.wikimedia.org/wiki/Commons:Credit_line). Reuse steps are in [Commons:Reusing content outside Wikimedia](https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia).

#### 2.2 Image search via the API (verified by request)

```
GET https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2
    &generator=search&gsrsearch=Brot%20filetype:bitmap&gsrnamespace=6&gsrlimit=20
    &prop=imageinfo&iiprop=url|extmetadata|mime&iiurlwidth=330
    &iiextmetadatafilter=LicenseShortName|LicenseUrl|Artist|AttributionRequired
```

* Namespace 6 is `File:`. `iiurlwidth` returns a `thumburl`. In the live test, a request for 400 px came back as a **500px** thumbnail on `thumb.wikimedia.org`. Commons search relevance is mediocre (the "Brot" query returned portraits of people named Brot first). Expect to need curation or a human pick step.

#### 2.3 User-Agent, rate limits and etiquette

* **User-Agent is required.** Use the form `<client>/<version> (<contact: URL or email>) <library>/<version>`. Generic agents (`curl`, `python-requests`, `Python-urllib`) "may be blocked". Do not copy a browser UA. Browser-side JavaScript should send `Api-User-Agent` ([User-Agent policy](https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_User-Agent_Policy)).
* **Action API ([Robot policy](https://wikitech.wikimedia.org/wiki/Robot_policy)):** when unauthenticated, use **concurrency 1 and fewer than 5 requests/s**. When authenticated (OAuth 2), the limits rise to concurrency 3 and 10 requests/s. Batch titles. Honour `429` + `Retry-After`. Use `Accept-Encoding: gzip`.
* **Media (`upload.wikimedia.org`) ([Robot policy](https://wikitech.wikimedia.org/wiki/Robot_policy)):** "total concurrency of at most 2, and limit your total download speed to 25 Mbps". Use only originals or **standard thumbnail sizes**. Prefer thumbnails.
* **Standard thumbnail widths:** 20, 40, 60, 120, 250, 330, 500, 960, 1280, 1920, 3840. "Direct requests (hotlinking) will be rejected unless they use a standard size" ([Common thumbnail sizes](https://www.mediawiki.org/wiki/Common_thumbnail_sizes), phab T414805).
* API etiquette: send requests in series rather than in parallel, and use `maxlag` for non-interactive jobs ([API:Etiquette](https://www.mediawiki.org/wiki/API:Etiquette)). Operators must "follow the requirements of the content licenses when republishing downloaded or cached data" ([API Usage Guidelines](https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_API_Usage_Guidelines)).

#### 2.4 Hotlinking vs caching

* Hotlinking is "possible, but is not recommended" ([Commons:Reusing content outside Wikimedia](https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia)). The Robot policy says to "consider if dumps are more efficient than live requests".
* Downloading and self-hosting is allowed, because the licence permits redistribution. The condition is that you keep the licence obligations: attribution, a licence link, and share-alike for modified CC BY-SA media.
* **Recommendation:** download each audio or image file once, at import time or on first use. Cache it on the Pi or in object storage, keep its `extmetadata`, and serve it yourself. This is also what makes offline/PWA caching legally straightforward. Responses carry `access-control-allow-origin: *` (observed), so client-side fetches work too.

#### 2.5 Formats: Ogg vs MP3, and Safari

* Commons audio is mostly Ogg (`application/ogg`, Vorbis or Opus). **Commons generates MP3 transcodes**, reachable at `https://upload.wikimedia.org/wikipedia/commons/transcoded/<h>/<hh>/<File>.ogg/<File>.ogg.mp3`. Wiktextract already exposes this as `mp3_url`, and the API lists it under `videoinfo.derivatives` (the live HEAD request returned 200, `audio/mpeg`).
* **Safari:** WebKit says "Safari 18.4 … adding Ogg container support for both Opus and Vorbis audio on macOS Sequoia 15.4, iOS 18.4, iPadOS 18.4" ([WebKit blog: Safari 18.4](https://webkit.org/blog/16574/webkit-features-in-safari-18-4/)). caniuse confirms that iOS Safari ≤18.3 supported Vorbis only outside an Ogg container ([caniuse ogg-vorbis](https://caniuse.com/ogg-vorbis), [caniuse opus](https://caniuse.com/opus)).
* **Risk:** iPads that cannot update to iPadOS 18.4 or later, or that have not updated, still **cannot play `.ogg`**.
* **Recommendation:** store and serve **MP3**, either the Commons transcode or your own ffmpeg conversion. Optionally also serve Ogg through `<source>` fallbacks. Keep the original filename and licence with the file.

---

### 3. Tatoeba

#### 3.1 Export files (weekly, "updated every Saturday at 6:30 a.m. (UTC)")

Source: [tatoeba.org/en/downloads](https://tatoeba.org/en/downloads). Directory listings: [downloads.tatoeba.org/exports/](https://downloads.tatoeba.org/exports/) and [per_language/deu/](https://downloads.tatoeba.org/exports/per_language/deu/). Sizes are from the 12 Dec 2026 export.

| File | Columns | Size |
|---|---|---|
| `per_language/deu/deu_sentences.tsv.bz2` | `id ⇥ lang ⇥ text` | 12.2 MB |
| `per_language/deu/deu_sentences_detailed.tsv.bz2` | `id ⇥ lang ⇥ text ⇥ username ⇥ date added ⇥ date modified` (**required for attribution**) | 17.8 MB |
| `per_language/deu/deu-eng_links.tsv.bz2` | `deu_id ⇥ eng_id` | 3.6 MB |
| `per_language/deu/deu_sentences_with_audio.tsv.bz2` | `sentence id ⇥ audio id ⇥ username ⇥ license ⇥ attribution URL` | 190 KB |
| `per_language/deu/deu_sentences_CC0.tsv.bz2` | `id ⇥ lang ⇥ text ⇥ date modified` | 1.9 KB |
| `per_language/eng/eng_sentences.tsv.bz2` | English side of the pairs | (download separately) |
| Global `sentences.csv` / `links.csv` / `sentences_with_audio.csv` | All languages | 764 MB / 461 MB / 72 MB uncompressed |

#### 3.2 Counts (verified by request, export of 2026-12-12)

* German sentences: **789,356**
* deu→eng link rows: **588,094**, covering **499,256** distinct German sentences with at least one English translation
* German audio recordings: **32,941**, on **32,938** sentences
* By licence:
  * **16,345 (49.6%) have no licence**, from users including mramosch, Oblomov, BraveSentry and MUIRIEL
  * **11,262 are CC BY-NC 4.0** (e.g. driini, gretelen)
  * **5,334 are CC BY 4.0** (e.g. MisterTrouser, Yeti)
* German CC0 sentences: **46**. The CC0 subset is negligible for German.

#### 3.3 Licences

* Sentences: "These files are released under CC BY 2.0 FR. A part of our sentences are also available under CC0 1.0" ([downloads](https://tatoeba.org/en/downloads)). Attribution means citing the author's name ([Terms of use §6.2](https://tatoeba.org/en/terms_of_use)).
  * Store `username` from `sentences_detailed`. Display "Sentence by <user>, Tatoeba, CC BY 2.0 FR" and link to `https://tatoeba.org/en/sentences/show/<id>`.
* Audio licences are **set per contributor** and exposed per recording: "If the license field is empty, you may not reuse the audio outside the Tatoeba project" ([downloads](https://tatoeba.org/en/downloads)). Contributors apply "the same license for all the audio contributions" ([Terms §6.3](https://tatoeba.org/en/terms_of_use)).
  * **Import rule:** keep only rows with a non-empty licence.
  * **CC BY-NC 4.0** is acceptable for a non-commercial invite-only app, but becomes a blocker if the app is ever monetised.
* Audio URL: `https://tatoeba.org/audio/download/<audio_id>`. This 301-redirects to `/en/audio/download/<id>` and returns `audio/mpeg` (an MP3 file, e.g. `85-566395.mp3`). The response is MP3, so it plays on Safari. It is also exposed as `GET https://api.tatoeba.org/v1/audios/{id}/file`.

#### 3.4 API

* [api.tatoeba.org](https://api.tatoeba.org/) ([OpenAPI JSON](https://api.tatoeba.org/openapi.json)): "This API is currently read-only, but open to the public without authentification."
  * **`/v1` endpoints are stable**: `GET /v1/sentences/{id}`, `GET /v1/sentences` (search; `sort` is required), `GET /v1/audios/{id}/file`.
  * **`/unstable` endpoints "may change at any point"**: `/unstable/audios` returns `author`, `license`, `attribution_url`, `download_url`; `/unstable/users/{username}`.
  * No published rate limit was found.
* **Recommendation:** use the weekly TSV exports for bulk import, plus an optional weekly refresh job. Use the API only for ad-hoc lookups.

---

### 4. Unsplash API

* **Cost:** signing up and using the API at Demo status is free ([When to apply for a higher rate limit](https://help.unsplash.com/en/articles/3887917-when-should-i-apply-for-a-higher-rate-limit)). The API Terms reserve the right to "charge a technology fee to certain businesses" ([API Terms](https://unsplash.com/api-terms)).
* **Rate limits:** Demo is **50 requests/hour**. Production is **1,000 requests/hour** after approval. Only `api.unsplash.com` JSON calls count; `images.unsplash.com` image loads do not ([Documentation: Rate limiting](https://unsplash.com/documentation#rate-limiting)).
  * Demo is intended for "small personal projects that aren't intended for the public".
  * Production approval requires an application with screenshots, a relevant title and description, and compliance with the guidelines ([help article](https://help.unsplash.com/en/articles/3887917-when-should-i-apply-for-a-higher-rate-limit)).
* **Hotlinking is mandatory:** "All API uses must use the hotlinked image URLs returned by the API under the `photo.urls` properties. This applies to all uses of the image" ([API Guidelines](https://help.unsplash.com/en/articles/2511245-unsplash-api-guidelines); [Hotlinking guideline](https://help.unsplash.com/en/articles/2511271-guideline-hotlinking-images)).
  * Self-hosting requires contacting the API team.
  * The terms call failure to hotlink a "material breach" ([API Terms §6](https://unsplash.com/api-terms)).
  * **So you cannot store image files on the Pi.** Store only the photo id, `urls.*`, photographer name and profile link. Whether browser or service-worker caching of hotlinked URLs is allowed is not addressed.
* **Download tracking:** when the user does something "similar to a download" (e.g. picks the image for a card), call `photo.links.download_location` with your `client_id`, asynchronously. It is "purely an event endpoint" and must not be used to embed the image ([Triggering a download](https://help.unsplash.com/en/articles/2511258-guideline-triggering-a-download)).
* **Attribution:** "Photo by <Name> on Unsplash". Both links must carry `?utm_source=<your_app_name>&utm_medium=referral`, e.g. `https://unsplash.com/@anniespratt?utm_source=your_app_name&utm_medium=referral` ([Attribution guideline](https://help.unsplash.com/en/articles/2511315-guideline-attribution)).
* **Other rules:** keep keys secret by proxying through the backend. Do not make users register Unsplash developer accounts. Do not replicate Unsplash's core experience ([Guidelines](https://help.unsplash.com/en/articles/2511245-unsplash-api-guidelines)).

---

### 5. Alternative image source: Openverse (brief)

* `GET https://api.openverse.org/v1/images/?q=bread&license_type=commercial` (verified by request). Each result includes `license`, `license_version`, `license_url`, `creator`, `creator_url`, `foreign_landing_url`, `url`, `thumbnail`, and a ready-made **`attribution`** string, e.g. *"French bread" by Nikchick is licensed under CC BY-SA 2.0…*. Results aggregate Flickr, Wikimedia and other sources.
* **Rate limits** (observed headers): anonymous `100/min` burst and `1000/day` sustained. OAuth2 `client_credentials` registration via `/v1/auth_tokens/register/` gives "slightly higher limits" ([API schema](https://api.openverse.org/v1/schema/?format=json)).
* **Terms:** Openverse "does not verify its licensing status"; users are "responsible for independently verifying" it, and Openverse "reserves the right to charge fees for commercial uses … and/or for heavy usage" ([Terms of Service](https://docs.openverse.org/terms_of_service.html)).
* **Verdict:** a good discovery layer for CC images that can be stored. Re-verify each licence at `foreign_landing_url` before saving a file.

---

### 6. German word frequency and CEFR lists

#### 6.1 Frequency lists

| Option | Licence (verified) | Status | Verdict |
|---|---|---|---|
| **Leipzig Corpora Collection** downloads (e.g. `deu_news_2025_1M.tar.gz`, 226 MB; `deu_mixed-typical_2011_1M`, 98 MB) | Download corpora are **CC BY 4.0**. The web portal and queries are CC BY-NC ([Terms of Usage](https://wortschatz.uni-leipzig.de/en/usage)). | Current: news corpora for 2023, 2024 and 2025 are listed ([German downloads](https://wortschatz.uni-leipzig.de/en/download/deu)) | **Recommended.** Each archive contains `*-words.txt` (`id ⇥ word ⇥ frequency`), verified on the 10K corpus. Frequencies are for word forms, not lemmas, so lemmatise via wiktextract. Credit: "Leipzig Corpora Collection (2025): German news corpus …". |
| hermitdave **FrequencyWords** (OpenSubtitles 2016/2018) | Content **CC BY-SA 4.0**, code MIT ([README](https://github.com/hermitdave/FrequencyWords)) | Static, 2018 data. `content/2018/de/de_50k.txt` (`word count`, lowercased: `ich 5890279`) | **Acceptable alternative.** Subtitle-based, so it reflects spoken usage well, but it is share-alike and noisy. |
| **wordfreq** | Code Apache-2.0, data **CC BY-SA 4.0**. Includes SUBTLEX data used by permission ([README](https://github.com/rspeer/wordfreq)) | **Frozen:** "a snapshot of language usage through about 2021 … unlikely to be updated again" ([README](https://github.com/rspeer/wordfreq), [SUNSET.md](https://github.com/rspeer/wordfreq/blob/master/SUNSET.md)). The author says exporting it to CSV "does not follow the CC-By-SA license". | Usable through the Python library at build time, but awkward to ship as data. |
| **SUBTLEX-DE** | A third-party mirror reports **CC BY-NC-ND 3.0** ([OSF wiki](https://osf.io/479um/wiki)). The original page `crr.ugent.be/archives/534` now returns **404**. | Unclear provenance | **Avoid.** Its NC-ND terms forbid derivatives. |
| **DeReWo** (IDS) | "Commercial use of DeReWo lists is prohibited." "Passing on the DeReWo lists without the corresponding documentation is not allowed." ([IDS DeReWo page](https://www.ids-mannheim.de/en/s/corpus-linguistics/projects/methods-of-analysis/corpus-based-lemma-and-word-form-lists/)) | Latest is 2014 (DeReKo-2014-II, 100k word form + lemma + POS). It is lemmatised, which is useful. | Usable privately at most, and not redistributable. **Avoid for an app.** |

**Recommendation:** Leipzig `deu_news_2025_1M` (CC BY 4.0), optionally blended with the hermitdave 2018 subtitle list (CC BY-SA 4.0) for colloquial weight. Lemmatise with the wiktextract form→lemma table. Show the credits in the About page.

#### 6.2 CEFR (A1/A2) lists

* **Goethe-Institut:** the Start Deutsch 1 list (about 650 words, with example sentences) says it is "als Information und Referenz für alle Interessenten gedacht" ([A1 SD1 Wortliste](https://www.goethe.de/pro/relaunch/prf/ca/A1_SD1_Wortliste_02.pdf)). There is no open licence, and the Fit 1 list carries a "© Goethe-Institut" notice (per its PDF). **Treat these lists as copyrighted.**
  * Do not bundle or redistribute them, including their example sentences.
  * Several GitHub repos copy them with no licence (e.g. [ilkermeliksitki/goethe-institute-wordlist](https://github.com/ilkermeliksitki/goethe-institute-wordlist)). Those copies do not make the content free.
* **GerVLPro** (LREC 2026; 4,015 lemma-POS entries, A1: 611, A2: 1,134): its licence allows "noncommercial academic research" only. "Redistribution of the table and all other uses require prior written permission" ([LICENSE](https://github.com/noahmanu/gervlpro/blob/main/LICENSE.md), [paper](https://aclanthology.org/2026.lrec-1.935/)). It is **not usable without permission**. Asking the authors is an option.
* **DAFlex** (UCLouvain): a CEFR-graded receptive lexicon offered as an online search tool. No download licence is stated ([DAFlex](https://cental.uclouvain.be/cefrlex/daflex/)).
* **Conclusion:** I found **no openly licensed German CEFR word list**. Practical options:
  1. Approximate levels from frequency rank (for example, the top ~1,000 lemmas ≈ A1–A2; this is a heuristic).
  2. Let users tag their own cards.
  3. Ask GerVLPro's authors for permission.

---

### 7. Forvo (for the record)

* **Paid:**
  * Non-Profit: $2/month, 500 requests/day, no commercial use
  * Commercial Small Business: $28.95/month
  * Corporate: on request

  Source: [Plans and pricing](https://api.forvo.com/plans-and-pricing/).
* Audio links are valid for 2 hours. "**It is not allowed to cache audio pronunciations**" ([General information](https://api.forvo.com/documentation/general-information/)). Caching is incompatible with an offline-capable flashcard app, so **do not use Forvo.**

---

### 8. Cross-cutting obligations that affect architecture

1. **Per-asset provenance table.** Every audio file, image and example sentence needs these fields stored with it: `source`, `source_url`, `author`, `licence_short`, `licence_url`, `attribution_html`, `fetched_at`, and `modified` (bool). Commons, Openverse and Tatoeba licences vary per item.
2. **Attribution UI.** Show a short credit on, or one tap from, each card ("Audio: Kampy, CC BY-SA 3.0, Wikimedia Commons"). Add a global About/Credits page for Wiktionary, Leipzig and Tatoeba.
3. **Share-alike.** Any exported decks or dumps that contain Wiktionary or CC BY-SA data must be offered under CC BY-SA 4.0. This does not affect your app's code licence.
4. **Licence filters at import.** Drop Tatoeba audio with an empty licence. Flag `NC` licences (Tatoeba CC BY-NC 4.0) so they can be purged if the app ever becomes commercial. Skip Commons files whose `extmetadata` shows non-free or `Restrictions` values.
5. **Audio format.** Serve MP3, because iPadOS below 18.4 cannot play Ogg. Use Commons `mp3_url` transcodes or your own ffmpeg conversion, and cache them locally.
6. **Unsplash is the exception to "cache everything".** Its images must be hotlinked, which needs the network and breaks offline use. They also need the download-event call and utm-tagged attribution. Prefer Commons/Openverse images that can be stored.
7. **Wikimedia etiquette.** Use a descriptive User-Agent with contact details, run requests serially (under 5 requests/s unauthenticated), allow at most 2 parallel media downloads, and use standard thumbnail widths only.


---

## Frontend, PWA and iPad

*Researched 2026-12-13. Version numbers and release dates come from the live npm registry (`https://registry.npmjs.org/<pkg>`, `dist-tags.latest` and `time`). Behaviour claims link to official docs, release notes, WebKit posts, caniuse or MDN browser-compat-data (BCD 8.1.13, 2026-12-10).*

> **Corrections to the brief.** Several majors have moved past what the brief expected:
> - React Router is on **v8**, not v7.
> - TypeScript is on **v7** (the native Go port).
> - Vite is on **8**, Vitest on **5**, ESLint on **10**, Motion on **15**.
> - The current Apple OS is **iPadOS 27.x**, not 18/26. caniuse already lists iOS Safari 27.2.
> - shadcn/ui now uses **Base UI** by default, not Radix.

### 1. Version table

| Package | Latest stable | Released | Status / notes |
|---|---|---|---|
| `react` / `react-dom` | **19.3.1** | 2026-10-14 | Active. 19.3.0 shipped 2026-09-09. Backport lines exist (19.2.9, 19.1.10, 19.0.9). [npm](https://www.npmjs.com/package/react) |
| `vite` | **8.4.2** | 2026-12-08 | Vite 8 GA 2026-03-12. Uses **Rolldown** as its single bundler. Needs Node **^20.19 \|\| >=22.12**. [Vite 8 announcement](https://vite.dev/blog/announcing-vite8), [npm](https://www.npmjs.com/package/vite) |
| `@vitejs/plugin-react` | **6.3.1** | 2026-12-02 | Peer `vite ^8`. Babel is now optional through `@rolldown/plugin-babel` (needed for React Compiler). [npm](https://www.npmjs.com/package/@vitejs/plugin-react) |
| `typescript` | **7.0.2** (latest), 6.0.3 | 2026-07-08 | TS 7 is the native port and **ships no compiler API**. 7.1 is in RC (7.1.1-rc). [TS 7.0 announcement](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/) |
| `@typescript/typescript6` | 6.0.2 | 2026 | Compatibility package for tools that need the TS API. [TS 7.0 announcement](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/) |
| `tailwindcss` / `@tailwindcss/vite` | **4.3.5** | 2026-11-06 | Plugin peer is `vite ^5.2 \|\| ^6 \|\| ^7 \|\| ^8`. [npm](https://www.npmjs.com/package/@tailwindcss/vite), [docs](https://tailwindcss.com/docs/installation/using-vite) |
| `shadcn` (CLI) | **4.24.1** | 2026-12-04 | Very active. Base UI is the default since July 2026; Radix and React Aria are also supported. [changelog](https://ui.shadcn.com/docs/changelog/2026-07-base-ui-default) |
| `@base-ui/react` | **1.9.0** | 2026-10-09 | The old `@base-ui-components/react` is **deprecated** ("renamed to @base-ui/react"). [npm](https://www.npmjs.com/package/@base-ui/react) |
| `radix-ui` | 1.8.4 | 2026-12-07 | Still maintained. [npm](https://www.npmjs.com/package/radix-ui) |
| `react-router` | **8.5.4** | 2026-12-09 | v7 is still patched (7.18.7, 2026-11-24). v8 needs Node 22.22+, React 19.2.7+, Vite 7+ and is ESM-only. [v8 blog](https://remix.run/blog/react-router-v8) |
| `@tanstack/react-query` | **5.108.7** | 2026-12-08 | v5 is still the current major. Peer `react ^18 \|\| ^19`. [npm](https://www.npmjs.com/package/@tanstack/react-query) |
| `zustand` | **5.1.0** | 2026-11-06 | v5 is current. [npm](https://www.npmjs.com/package/zustand) |
| `react-hook-form` | **7.93.0** | 2026-12-05 | Active. [npm](https://www.npmjs.com/package/react-hook-form) |
| `zod` | **4.6.7** | 2026-10-12 | Zod 4 is current. [npm](https://www.npmjs.com/package/zod) |
| `@hookform/resolvers` | **7.0.16** | 2026-12-13 | Peer `zod ^3.25.0 \|\| ^4.0.0`, so **Zod 4 is supported**. [npm](https://www.npmjs.com/package/@hookform/resolvers) |
| `dexie` | **4.4.7** | 2026-10-19 | Regular releases (about monthly in 2026). [npm](https://www.npmjs.com/package/dexie) |
| `dexie-react-hooks` | **4.4.0** | 2026-03-18 | Peer `dexie >=4.2 <5`, `react >=16`. [npm](https://www.npmjs.com/package/dexie-react-hooks) |
| `idb` | 8.0.4 | 2026-10-06 | Maintained. A tiny promise wrapper. [npm](https://www.npmjs.com/package/idb) |
| `vite-plugin-pwa` | **2.0.0** | 2026-10-03 | Peer `vite ^3.1 … ^8`, Workbox 7.4.1. Vite 8 support arrived in 1.3.0. v2 needs Node 20.19+. [releases](https://github.com/vite-pwa/vite-plugin-pwa/releases), [README](https://github.com/vite-pwa/vite-plugin-pwa) |
| `workbox-build` / `workbox-window` | 7.4.1 | 2026-05-04 | Maintained (released May 2026). [npm](https://www.npmjs.com/package/workbox-build) |
| `@serwist/vite` / `serwist` | **9.6.0** | 2026-11-25 | Active. Peer `vite >=5`. [docs](https://serwist.pages.dev/docs/vite), [npm](https://www.npmjs.com/package/@serwist/vite) |
| `@use-gesture/react` | 10.3.1 | **2024-03-21** | **Effectively unmaintained.** No release in about 33 months, last push to the repo 2024-07-15. Not archived. [npm](https://www.npmjs.com/package/@use-gesture/react), [repo](https://github.com/pmndrs/use-gesture) |
| `motion` | **15.0.2** | 2026-12-08 | Very active. 15.0.0 shipped 2026-12-04. [npm](https://www.npmjs.com/package/motion), [drag docs](https://motion.dev/docs/react-drag) |
| `vitest` / `@vitest/browser-playwright` | **5.1.2** | 2026-11-25 | Needs Node ^22.12 \|\| ^24 \|\| >=26. Peer `vite ^6.4 \|\| ^7 \|\| ^8`. [npm](https://www.npmjs.com/package/vitest), [browser mode](https://vitest.dev/guide/browser/) |
| `@playwright/test` | **1.66.0** | 2026-12-10 | Needs Node >=20. [npm](https://www.npmjs.com/package/@playwright/test) |
| `recharts` | **3.11.3** | 2026-11-29 | Peer includes React 19. [npm](https://www.npmjs.com/package/recharts) |
| `@visx/*` | 4.0.0 | 2026-06-11 | Peer React 18/19. [npm](https://www.npmjs.com/package/@visx/visx) |
| `uplot` | 1.6.32 | 2025-03-14 | Stable but releases are slow. [npm](https://www.npmjs.com/package/uplot) |
| `eslint` | **10.17.0** | 2026-12-11 | Flat config only. 9.39.5 is on the `maintenance` tag. Needs Node ^20.19 \|\| ^22.13 \|\| >=24. [npm](https://www.npmjs.com/package/eslint) |
| `typescript-eslint` | **8.75.0** | 2026-12-07 | Peer `typescript >=4.8.4 <6.1.0`, so **TS 7 is not supported**. [npm](https://www.npmjs.com/package/typescript-eslint), [issue #13196](https://github.com/typescript-eslint/typescript-eslint/issues/13196) (duplicate of pinned [#10940](https://github.com/typescript-eslint/typescript-eslint/issues/10940)) |
| `prettier` | 3.10.2 | 2026-12-03 | Active. [npm](https://www.npmjs.com/package/prettier) |
| `@biomejs/biome` | 2.6.11 | 2026-12-12 | Active. [npm](https://www.npmjs.com/package/@biomejs/biome) |

### 2. Core stack: React, Vite, TypeScript

- **React 19.3.1.** Use the current major. Every library recommended below declares React 19 in its peer dependencies (see the npm links in the table).
- **Vite 8 (Rolldown).** Vite 8 replaced the esbuild+Rollup pair with Rolldown, giving "up to 10-30x faster builds while maintaining full plugin compatibility". It needs Node 20.19+ or 22.12+ ([vite.dev blog](https://vite.dev/blog/announcing-vite8)).
  - Other parts of the stack need a newer Node: React Router 8 needs Node 22.22+ ([blog](https://remix.run/blog/react-router-v8)) and Vitest 5 needs Node 22.12+ or 24.
  - **Standardise the monorepo on Node 24 LTS.**
- **TypeScript 7 is a red flag for tooling.** TS 7 "does not ship with an API". A new API is expected in 7.1. Until then Microsoft recommends running 6.0 side by side for tools like typescript-eslint, through the alias `"typescript": "npm:@typescript/typescript6@^6.0.2"`, with `@typescript/native` added for the TS 7 `tsc` ([TS 7 announcement](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/)).
  - typescript-eslint 8.75 still declares `typescript <6.1.0`, and with TS 7.0.2 it fails with "typescript-eslint does not support TS 7.0" ([#13196](https://github.com/typescript-eslint/typescript-eslint/issues/13196)).
  - An experimental tsgo/IPC backend for TS 7.1 is in progress ([PR #12803](https://github.com/typescript-eslint/typescript-eslint/pull/12803), [#13360](https://github.com/typescript-eslint/typescript-eslint/issues/13360)).
  - **Recommendation:** pin `typescript` to **6.0.x** across the monorepo now (simplest; Vite does not type-check anyway). Optionally add TS 7 (`@typescript/native`) only for a fast `tsc --noEmit` CI step. Revisit once TS 7.1 and typescript-eslint support it.

### 3. Styling and components

- **Tailwind CSS 4.3 uses CSS-first configuration.**
  - Install `tailwindcss` and `@tailwindcss/vite`, add `tailwindcss()` to the Vite `plugins`, and put `@import "tailwindcss";` in the CSS entry ([Tailwind docs](https://tailwindcss.com/docs/installation/using-vite)).
  - Design tokens go in CSS through `@theme`. No `tailwind.config.js` is needed.
  - Use `env(safe-area-inset-*)` and the `dvh`/`svh` units (see section 7) as arbitrary values or theme tokens.
- **shadcn/ui (CLI `shadcn@4.24.1`).**
  - `npx shadcn create` (December 2025) lets you pick the primitive library, style, icons and fonts ([changelog](https://ui.shadcn.com/docs/changelog/2025-12-shadcn-create)).
  - Since **July 2026, Base UI is the default** primitive library. Radix is "still fully supported" ([changelog](https://ui.shadcn.com/docs/changelog/2026-07-base-ui-default)), and React Aria became a third option (`--base aria`) the same month ([changelog](https://ui.shadcn.com/docs/changelog/2026-07-react-aria)).
  - Blocks exist for both Radix and Base UI ([changelog](https://ui.shadcn.com/docs/changelog/2026-02-blocks)).
  - The generated components target Tailwind v4 and React 19.
  - **Recommendation:** start a new project on **Base UI** (`@base-ui/react` 1.9.0). Do not install the deprecated `@base-ui-components/react`.

### 4. Routing, server state, client state, forms

- **React Router 8.5.**
  - The three modes still exist: **Declarative** (`<BrowserRouter>`), **Data** (`createBrowserRouter` + `RouterProvider`, with loaders and actions) and **Framework** (a Vite plugin with type-safe route modules, SPA/SSR/SSG) ([modes](https://reactrouter.com/start/modes)).
  - v8 breaking changes are small. `react-router-dom` is removed (import from `react-router` and `react-router/dom`), the package is ESM-only, and it needs Node 22.22+, React 19.2.7+ and Vite 7+ ([upgrade guide](https://reactrouter.com/upgrading/v7), [changelog](https://reactrouter.com/changelog)).
  - **Recommendation for an offline-first Vite SPA PWA: Data mode.**
    - It keeps full control of the Vite config and the service-worker plugin.
    - It gives `loader`s, `useNavigation` pending states, `useBlocker` (to guard "leave mid-session") and `ScrollRestoration`.
    - The docs suggest Declarative mode if you "have a data layer that ... has its own abstractions" ([modes](https://reactrouter.com/start/modes)). With TanStack Query and Dexie as the data layer, Declarative mode would also work. Data mode costs little and adds `useBlocker`.
    - Framework mode brings SSR/pre-render machinery and its own Vite plugin, which you do not need.
- **TanStack Query 5.108.** Use it for server state (sync API calls, deck downloads). For offline use, set `networkMode: 'offlineFirst'` and treat Dexie as the source of truth for study data.
- **Zustand 5.1.** Use it for ephemeral UI and session state (current card, gesture state, settings mirror).
- **React Hook Form 7.93 + Zod 4.6 + @hookform/resolvers 7.0.16.** Compatible: the resolvers peer range is `zod ^3.25.0 || ^4.0.0` ([npm](https://www.npmjs.com/package/@hookform/resolvers)). Share Zod schemas between frontend and backend in a `packages/shared` workspace.

### 5. IndexedDB wrapper

- **Dexie 4.4.7** is actively maintained (seven releases between March and October 2026).
  - `dexie-react-hooks` 4.4.0 provides `useLiveQuery`, which re-renders React when the queried tables change.
  - Dexie also offers typed `EntityTable`, compound indexes, versioned schema migrations, and bulk operations.
  - An optional sync product, `dexie-cloud-addon` 4.4.16, exists, but you have your own Express/Postgres backend, so you do not need it.
- **`idb` 8.0.4** is a thin promise wrapper (about 1 kB). It has no reactivity, query helpers or migration ergonomics.
- **Recommendation: Dexie 4 + dexie-react-hooks.**
  - Model tables for `cards`, `reviews` (an append-only outbox for sync), `srsState`, `media` (Blob storage for licensed audio and images) and `meta`.
  - Use `idb` only inside the service worker if you need IndexedDB there and want a minimal footprint. Dexie also runs in service workers.

### 6. PWA tooling and caching strategy

- **vite-plugin-pwa 2.0.0 (2026-10-03)** is maintained and Vite-8 compatible.
  - Peer `vite ^3.1 … ^8.0.0`. Vite 8 support landed in 1.3.0 (2026-05-05) ([releases](https://github.com/vite-pwa/vite-plugin-pwa/releases)).
  - The v2 breaking change is small: Node 20.19+ and allowing `@vite-pwa/assets-generator` ^2 ([README](https://github.com/vite-pwa/vite-plugin-pwa)).
  - It is built on Workbox 7.4.1 (released 2026-05-04).
  - It ships manifest generation, an icon/splash assets generator, `virtual:pwa-register/react` (the `useRegisterSW` hook with an update prompt) and an `injectManifest` mode for a hand-written service worker.
- **Serwist (`@serwist/vite` 9.6.0, 2026-11-25)** is an actively developed Workbox fork with modern TypeScript service-worker APIs ([docs](https://serwist.pages.dev/docs/vite)).
  - Its Vite integration is thinner: no manifest or icon generation, and fewer React helpers.
  - Most Serwist users are on Next.js.
- **Recommendation: vite-plugin-pwa 2.x in `strategies: 'injectManifest'` mode, with a TypeScript `sw.ts` written using `workbox-precaching`, `workbox-routing` and `workbox-strategies`.**
  - **Justification:** it is the de facto Vite PWA plugin, it supports Vite 8, and it covers manifest, icons, registration and update UX.
  - `injectManifest` gives full control over caching, which the media licence rules need.
  - If Workbox stalls later, switching to Serwist's `injectManifest` is mechanical because the APIs are nearly identical.
- **Caching strategy:**
  1. **App shell precache.** Precache the hashed JS/CSS/HTML/fonts/icons through `self.__WB_MANIFEST`. Add a `NavigationRoute` to `index.html` (SPA fallback), with a denylist for `/api/*`.
  2. **No blanket runtime caching of media.** Add no `registerRoute` for `*.mp3|*.ogg|*.jpg` from third-party or CDN origins.
  3. **App-controlled media caching.** When the backend says an asset's licence permits offline storage (for example `offlineAllowed: true` with licence metadata), the app explicitly `fetch()`es it and stores it in **Cache Storage** (`caches.open('media-v1').put(url, res)`) or as a Blob in **Dexie**.
     - The service worker serves `media-v1` with `CacheOnly`/`CacheFirst` *only for URLs already present*. Everything else goes to the network.
     - Dexie Blobs give per-card bookkeeping, licence IDs and expiry dates in one transaction. Cache Storage gives native Range-request handling for `<audio>`. **Prefer Cache Storage for audio** and keep the licence and index metadata in Dexie.
     - On licence revocation or expiry, delete from both.
  4. **API calls are not cached by the service worker.** Use TanStack Query + Dexie, plus an outbox of reviews flushed on reconnect (see the Background Sync note in section 7).
  5. **Updates.** Use a `registerType: 'prompt'` UX, and never auto-reload in the middle of a study session.

### 7. Gestures (swipe-to-rate card)

- **`@use-gesture/react` 10.3.1 is effectively unmaintained.** Last release 2024-03-21, last repo push 2024-07-15, 57 open issues ([npm](https://www.npmjs.com/package/@use-gesture/react)). It still works with React 19 (peer `react >=16.8`), but **do not adopt it for a new app**.
- **Motion 15.0.2** (`motion/react`) is very active.
  - It has `drag`, `dragConstraints`, `dragElastic`, `dragDirectionLock`, `onDragEnd(event, info)` with `info.offset` and `info.velocity`, `useDragControls`, `useReducedMotion` and `MotionConfig reducedMotion="user"` ([drag](https://motion.dev/docs/react-drag), [gestures](https://motion.dev/docs/react-gestures), [useDragControls](https://motion.dev/docs/react-use-drag-controls)).
  - **Bundle cost:** the `motion` component loads "around 33kb" initially. `LazyMotion` + `m` brings the initial render to "just over 5kb", and drag and layout features load asynchronously on first use ([reduce bundle size](https://motion.dev/docs/react-reduce-bundle-size), [LazyMotion](https://motion.dev/docs/react-lazy-motion)).
  - For comparison, Bundlephobia reports `motion@15.0.2` at 70.5 kB gzip for the whole package and `@use-gesture/react` at 8.9 kB gzip ([bundlephobia API](https://bundlephobia.com/package/motion@15.0.2)).
- **Hand-rolled Pointer Events** cost 0 kB. They need `touch-action` CSS, `element.setPointerCapture(e.pointerId)`, `pointerdown/move/up/cancel` handlers and velocity tracking from the last few samples. They work identically for mouse, touch and pen.
- **Recommendation: hand-rolled Pointer Events in a small `useSwipeRating` hook.** Optionally use Motion (through `LazyMotion`) only for the fly-out and spring-back animation. If the team prefers less code, Motion's `drag="x"` with `onDragEnd` is the best-maintained library option.
- **Design requirements for the hook:**
  - **Threshold.** Commit when `|dx| > max(96px, 0.25 × cardWidth)` **or** `|vx| > 0.5 px/ms` with `|dx| > 32px`. Use direction locking: decide horizontal vs vertical after about 10 px.
  - **Prevent scrolling during the gesture.** On the study screen use `touch-action: none` on the card (or `pan-y` if vertical scrolling of long cards must survive). Use `overscroll-behavior: contain` on the container. Call `setPointerCapture` on `pointerdown`. Handle `pointercancel` as a snap-back.
  - **Mouse + touch + pen.** Pointer Events cover all three. Ignore non-primary pointers (`e.isPrimary`) to block multi-finger conflicts.
  - **Drag animation.** Apply `transform: translateX(dx) rotate(dx*k)` through a ref in requestAnimationFrame, not React state. For the fly-out use WAAPI or Motion `animate`.
  - **Reduced motion.** When `matchMedia('(prefers-reduced-motion: reduce)')` matches (or Motion's `useReducedMotion()` returns true), skip rotation and fly-out, use an instant or opacity transition, and keep the swipe threshold.
  - **Swipe and button can never both fire.** Use a single `commitRating(rating, source)` guarded by a per-card `committedRef` (or a Zustand state machine `idle → dragging → committing → done`) keyed by card ID. Disable the rating buttons (`pointer-events:none`, `aria-disabled`) while `dragging` or `committing`. Ignore `click` events that follow a drag (track `didDrag` when movement exceeded the slop). Make the persisted review write idempotent: a deterministic `reviewId` of cardId plus session step, deduplicated in Dexie and on the server.
  - **Accessibility.** Buttons and keyboard shortcuts must always be the primary path. Swipe is an enhancement.

### 8. iOS / iPadOS Safari PWA constraints (iPadOS 27 era)

| Topic | Status | Source |
|---|---|---|
| **Web Push** | Only in **Home Screen web apps** (iOS/iPadOS 16.4+). It needs the user to "Add to Home Screen" and a permission request from a user gesture. Since **iOS/iPadOS 18.4** there is also **Declarative Web Push**: the push payload describes the notification itself, so it can display without service-worker JavaScript, which makes it more reliable. It adds `window.pushManager`, can set the app badge, and uses APNs without an Apple Developer account. iOS caniuse still lists Push as partial with the note "Requires website to first be added to the Home Screen". | [WebKit 16.4 push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/), [Declarative Web Push](https://webkit.org/blog/16535/meet-declarative-web-push/), [caniuse push-api](https://caniuse.com/push-api), [MDN BCD Window.pushManager (iOS 18.4)](https://developer.mozilla.org/en-US/docs/Web/API/Window/pushManager) |
| **Badging** | `navigator.setAppBadge()` works in Home Screen web apps from iOS 16.4. | [BCD / MDN](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/setAppBadge), [WebKit badging](https://webkit.org/blog/14112/badging-for-home-screen-web-apps/) |
| **Storage quota** | Since Safari/iOS 17: the per-origin quota for a browser app is up to **60% of disk**, and up to 15% for other WebKit apps. The overall quota is 80%. Home Screen web apps get the same quota as in the browser. Handle `QuotaExceededError`. `navigator.storage.estimate()` is fully supported. | [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/) |
| **Eviction (7-day cap)** | ITP "deletes all cookies created in JavaScript and all other script-writeable storage after 7 days of no user interaction". That covers IndexedDB, localStorage, service-worker registrations and caches. **Home Screen web apps are exempt**: "ITP always skips that domain". Storage can still be evicted under disk pressure, in least-recently-used order. | [WebKit Tracking Prevention](https://webkit.org/tracking-prevention/), [storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/) |
| **`navigator.storage.persist()`** | Supported (iOS Safari 15.2+ per BCD; full Storage API since 17). WebKit grants it "based on heuristics like whether the website is opened as a Home Screen Web App". Call it after install or onboarding, and **always keep the server as the source of truth** (sync reviews promptly). | [BCD StorageManager.persist](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist), [storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/) |
| **Background Sync / Periodic Sync** | **Not supported** in Safari or iOS (BCD `SyncManager` and `PeriodicSyncManager` show `version_added: false`; caniuse "n" up to iOS 27.2). Do foreground sync instead: flush the Dexie outbox on app start, on `online`, on `visibilitychange` to visible, after each session, and on a timer while the app is open. Optionally try `SyncManager` where it exists (Chromium). | [caniuse background-sync](https://caniuse.com/background-sync), [MDN SyncManager](https://developer.mozilla.org/en-US/docs/Web/API/SyncManager) |
| **Audio formats** | **Ogg container with Opus and Vorbis is supported since Safari 18.4 / iOS & iPadOS 18.4** (March 2025). Earlier versions supported Opus only in CAF or WebM, and Vorbis without the Ogg container. MP3 is universally supported. **Recommendation:** serve **AAC in .m4a or MP3** as the baseline for maximum reach, including older iPads that cannot update past iPadOS 17. Optionally offer Opus through `<source>` or `canPlayType` feature detection to save bandwidth. | [WebKit Safari 18.4](https://webkit.org/blog/16574/webkit-features-in-safari-18-4/), [caniuse opus](https://caniuse.com/opus), [caniuse ogg-vorbis](https://caniuse.com/ogg-vorbis), [caniuse mp3](https://caniuse.com/mp3) |
| **Audio playback** | Autoplay with sound needs a user gesture. Start or unlock audio (or resume an `AudioContext`) inside a tap or pointer handler, and reuse one `HTMLAudioElement` per session so later `play()` calls are allowed. Media for licensed content should come from Cache Storage (section 6). | [WebKit autoplay policy](https://webkit.org/blog/7734/auto-play-policy-changes-for-macos/) (general policy; not re-verified for iPadOS 27) |
| **MediaRecorder (shadowing)** | Supported since Safari 14.1 / iOS 14.5. Before 18.4 it records **`audio/mp4` (AAC) only**. **Safari 18.4+ also records WebM with Opus** (`audio/webm;codecs=opus`) and, per the 18.4 notes, Ogg, fragmented MP4, ALAC and PCM. **Always feature-detect** with `MediaRecorder.isTypeSupported()` in this order: `audio/webm;codecs=opus`, then `audio/mp4`, then the default. Store `blob.type` alongside the recording. Microphone access needs a user gesture and HTTPS. | [WebKit MediaRecorder](https://webkit.org/blog/11353/mediarecorder-api/), [Safari 18.4](https://webkit.org/blog/16574/webkit-features-in-safari-18-4/), [caniuse](https://caniuse.com/mediarecorder), [MDN isTypeSupported](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/isTypeSupported_static) |
| **Safe areas** | `env(safe-area-inset-*)` is supported (iOS 11.2+, with `constant()` before that). It needs `<meta name="viewport" content="..., viewport-fit=cover">` and `apple-mobile-web-app-status-bar-style`. | [caniuse css-env-function](https://caniuse.com/css-env-function) |
| **Viewport units** | `dvh`/`svh`/`lvh` are supported since iOS 15.4. Use `min-h-dvh` for the app shell. | [caniuse viewport-unit-variants](https://caniuse.com/viewport-unit-variants) |
| **On-screen keyboard** | The **VirtualKeyboard API is not supported** in Safari (BCD false; [WebKit bug 230225](https://webkit.org/b/230225)). `window.visualViewport` is supported since iOS 13. Listen to `visualViewport` `resize`/`scroll` to compute the keyboard inset (`innerHeight - vv.height - vv.offsetTop`), lift the typing answer field and action bar, and use `scrollIntoView` on focus. | [MDN VirtualKeyboard](https://developer.mozilla.org/en-US/docs/Web/API/VirtualKeyboard), [MDN VisualViewport](https://developer.mozilla.org/en-US/docs/Web/API/VisualViewport) |
| **Service workers** | Supported (iOS 11.3+). | [caniuse](https://caniuse.com/serviceworkers) |

### 9. Testing

- **Vitest 5.1.2**
  - Use it for unit and component tests (jsdom or happy-dom).
  - **Browser mode** runs tests in real browsers through a provider package: `@vitest/browser-playwright` 5.1.2, webdriverio, or `preview`.
  - The Playwright provider supports `chromium`, `firefox` and **`webkit`**.
  - The docs recommend Playwright and say `preview` "relies on simulating events instead of using Chrome DevTools Protocol" ([Vitest browser guide](https://vitest.dev/guide/browser/)).
  - Use browser mode with WebKit for the gesture hook, IndexedDB and Dexie, and MediaRecorder feature-detection tests.
- **Playwright 1.66.0**
  - Built-in iPad descriptors include **"iPad Pro 11"**, "iPad Pro 11 landscape" (1194×834, DPR 2, `isMobile: true`, `hasTouch: true`, `defaultBrowserType: 'webkit'`, Safari/27.2 UA), "iPad (gen 11)", "iPad (gen 5/6/7)" and "iPad Mini", each with a landscape variant. This was verified in the `playwright-core@1.66.0` device registry; the public list is at [playwright.dev/docs/emulation](https://playwright.dev/docs/emulation).
  - Define a `webkit-ipad` project with `use: { ...devices['iPad Pro 11 landscape'] }`.
  - **Touch swipes:** Playwright's guidance is to **dispatch events manually** with `locator.dispatchEvent()`, using TouchEvents with `Touch` points for touch handlers. Note that `isTrusted` will be false ([Playwright touch events](https://playwright.dev/docs/touch-events)).
  - For a **Pointer Events** implementation, either dispatch `pointerdown/move/up` with `pointerType: 'touch'` through `dispatchEvent`, or drive `page.mouse.down/move/up` with `steps`, which produces real pointer events of type `mouse`.
  - Do not gate gesture logic on `isTrusted`.
  - Keep **real-device manual QA on an iPad**. Playwright WebKit is not iPadOS Safari: there is no Home Screen mode, no push, and none of the iOS audio or keyboard quirks.

### 10. Charting (statistics and heatmap)

Bundle sizes are from Bundlephobia (minified + gzip, whole package):

| Library | Size | Notes |
|---|---|---|
| **Recharts 3.11.3** | about 178 kB gzip | Declarative, React 19 peer, fastest to build bar and line charts. Heavy: it pulls d3-scale, d3-shape and es-toolkit. There is no native calendar heatmap. ([bundlephobia](https://bundlephobia.com/package/recharts@3.11.3)) |
| **visx 4.0** | `@visx/heatmap` about 1.1 kB gzip, plus scales and shape | Modular low-level primitives with React 18/19 peers. Fits a GitHub-style review heatmap (`HeatmapRect`) at a small cost. ([npm](https://www.npmjs.com/package/@visx/visx)) |
| **uPlot 1.6.32** | about 22 kB gzip | Canvas, fastest for large time series, imperative (not React-idiomatic). Last release March 2025. ([bundlephobia](https://bundlephobia.com/package/uplot@1.6.32)) |

**Recommendation:**
- Use **visx** (`@visx/heatmap`, `@visx/scale`, `@visx/shape`, `@visx/axis`) for the streak/review heatmap and the simple bar and line charts. It keeps the bundle small and styles naturally with Tailwind tokens.
- If developer speed matters more, use **Recharts 3** but **lazy-load the Stats route** (`React.lazy` or a route `lazy`) so it never enters the study-path bundle.
- Either way, the heatmap can be a 50-line custom SVG.

### 11. Lint and format (monorepo)

- **ESLint 10.17** (flat config only) + **typescript-eslint 8.75** (the `typescript-eslint` meta-package with `tseslint.config(...)` and `projectService: true`) + `eslint-plugin-react-hooks` (and the React Compiler lint rules if you adopt the compiler).
  - **Blocker:** typescript-eslint requires TS **<6.1**. Pin TS 6.0.x, or alias it through `@typescript/typescript6` ([TS 7 blog](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/), [issue](https://github.com/typescript-eslint/typescript-eslint/issues/13196)).
- **Prettier 3.10 vs Biome 2.6.** Biome is a single fast Rust binary (formatter + linter) and suits a monorepo with one root `biome.json`. However, its type-aware lint coverage is narrower than typescript-eslint.
- **Recommendation:**
  - **Biome 2.x as the formatter** (and for its basic lint rules, optional).
  - **ESLint 10 + typescript-eslint** only for type-aware rules and React-hooks rules. Disable ESLint stylistic rules to avoid overlap.
  - Teams that want the most conventional setup can use **ESLint + Prettier**; both are actively maintained.
  - Run everything from the root, using workspace-level configs that extend a shared `packages/config`.

### 12. Summary of recommendations

| Area | Pick |
|---|---|
| Framework | React 19.3 + Vite 8 + `@vitejs/plugin-react` 6, on Node 24 LTS |
| TypeScript | **6.0.x** for now (typescript-eslint compatible). TS 7 optional, CI-only. |
| Styling | Tailwind 4.3 (`@tailwindcss/vite`, `@theme` in CSS) + shadcn CLI 4.24 with **Base UI** |
| Routing | React Router **8.5 in Data mode** (`createBrowserRouter`) |
| State | TanStack Query 5 (server), Zustand 5 (UI/session), Dexie 4.4 + `useLiveQuery` (offline source of truth) |
| Forms | react-hook-form 7.93 + Zod 4.6 + @hookform/resolvers 7 |
| PWA | vite-plugin-pwa 2.0 with `injectManifest` (Workbox 7.4). Precached shell. Licence-gated, app-initiated media caching in Cache Storage plus a Dexie index. Foreground outbox sync. |
| Gestures | Hand-rolled Pointer Events hook (optionally Motion 15 through `LazyMotion` for animation). Do not use @use-gesture. |
| Audio | AAC/MP3 baseline; Opus/Ogg as an option on iOS 18.4+. MediaRecorder with `isTypeSupported` negotiation (webm/opus, then mp4/AAC). |
| Tests | Vitest 5 (+ browser mode with Playwright WebKit) and Playwright 1.66 with an `iPad Pro 11 landscape` WebKit project. Real-iPad manual QA. |
| Charts | visx (heatmap + simple charts), or a lazy-loaded Recharts 3 |
| Lint/format | ESLint 10 + typescript-eslint 8 (type-aware) + Biome 2 (format), or Prettier 3 |


---

## Backend, database, auth and FSRS

Research date: 2026-12-13. Every version below was checked against the npm registry (`https://registry.npmjs.org/<pkg>`, `dist-tags.latest` and publish date), GitHub releases, or official docs on that date. Version strings change quickly, so pin exact versions in the lockfile.

### Version table (as of 2026-12-13)

| Component | Recommended version | Status / notes | Source |
|---|---|---|---|
| Node.js | **26.x "Lithium"** (26.15.0, 2026-12-07) | Active LTS since 2026-10-28; maintenance from 2027-10-20; **EOL 2029-04-30** | https://github.com/nodejs/Release/blob/main/schedule.json , https://nodejs.org/dist/index.json |
| Node.js (fallback) | 24.x "Krypton" | Maintenance LTS since 2026-10-20, EOL 2028-04-30 | same |
| Docker `node` | `node:26-trixie-slim` / `node:26-bookworm-slim` / `node:26-alpine` | All publish `linux/amd64` + `linux/arm64/v8` | https://hub.docker.com/_/node |
| Express | **5.3.0** (2026-10-09) | v5 = `ACTIVE`; v4 in `MAINTENANCE` until Dec 2027 | https://expressjs.com/en/support/ , https://github.com/expressjs/express/releases |
| PostgreSQL | **18 (18.7)** for production now; 19.0 released 2026-11-19 | 18 is supported until 2030-11-14, 19 until 2031-11-19 | https://www.postgresql.org/support/versioning/ |
| Docker `postgres` | `postgres:18` / `postgres:18-alpine` (or `19`) | amd64, arm64/v8, arm/v7 and others | https://hub.docker.com/_/postgres |
| drizzle-orm | **1.0.0-rc.6** (`@rc`), or stable 0.45.4 | v1 is at RC; the docs now target `drizzle-orm@rc` | https://www.npmjs.com/package/drizzle-orm , https://orm.drizzle.team/docs/upgrade-v1 |
| drizzle-kit | 1.0.0-rc.6 (`@rc`), or stable 0.31.11 | Keep it in step with drizzle-orm | https://www.npmjs.com/package/drizzle-kit |
| drizzle-zod | 0.8.3 (for 0.45.x only) | In v1, Zod support is built in as `drizzle-orm/zod` | https://orm.drizzle.team/docs/zod |
| Prisma (alternative) | @prisma/client **7.10.1** / prisma 7.10.1 | **Warning: `prisma@latest` on npm is `8.0.0-rc.43`** | https://www.npmjs.com/package/prisma?activeTab=versions |
| better-auth | **1.7.30** (2026-12-07) | 1.8 is in beta | https://github.com/better-auth/better-auth/releases |
| @node-rs/argon2 | **2.2.2** (2026-10-06) | Prebuilt for linux arm64/x64, gnu and musl | https://www.npmjs.com/package/@node-rs/argon2 |
| argon2 (node-argon2) | 0.45.3 (2026-12-12) | Prebuilt for arm64 (Ubuntu and Alpine) | https://github.com/ranisalt/node-argon2#prebuilt-binaries |
| helmet | **9.0.0** (2026-12-08) | Needs Node 22+ | https://github.com/helmetjs/helmet/blob/main/CHANGELOG.md |
| express-rate-limit | **8.7.6** | | https://www.npmjs.com/package/express-rate-limit |
| cors | 2.8.6 | | https://www.npmjs.com/package/cors |
| csrf-csrf | 4.1.0 | Signed double-submit cookie | https://www.npmjs.com/package/csrf-csrf |
| csurf | 1.11.0 (2020) | **Deprecated/archived** | https://www.npmjs.com/package/csurf |
| pino / pino-http | **10.4.0 / 11.0.0** | pino-http 11 depends on pino ^10 | https://www.npmjs.com/package/pino , https://www.npmjs.com/package/pino-http |
| zod | **4.6.7** | Zod 3 is "functionally end-of-life" | https://zod.dev/library-authors |
| @asteasolutions/zod-to-openapi | 9.2.0 (2026-12-12) | peer `zod ^4` | https://www.npmjs.com/package/@asteasolutions/zod-to-openapi |
| zod-openapi (samchungy) | 6.0.3 | peer `zod ^4`, Node ≥22.14 | https://www.npmjs.com/package/zod-openapi |
| pg-boss | **12.41.0** (2026-12-04) | Node ≥22.12, PostgreSQL ≥13 | https://github.com/timgit/pg-boss |
| graphile-worker | 0.18.1 (2026-12-01) | Node ≥22.18; still 0.x | https://github.com/graphile/worker/releases |
| ts-fsrs | **6.0.1** (2026-11-22) | Node ≥24; FSRS-7 by default | https://github.com/open-spaced-repetition/ts-fsrs |
| @open-spaced-repetition/binding | **0.6.3** (2026-11-25) | Node ≥24; "public beta"; prebuilt linux-arm64 | https://github.com/open-spaced-repetition/ts-fsrs/tree/main/packages/binding |
| pg (node-postgres) | 8.23.1 | | https://www.npmjs.com/package/pg |

---

### 1. Node.js

- **Active LTS on 2026-12-13 is Node.js 26 ("Lithium").** It became LTS on 2026-10-28, moves to maintenance on 2027-10-20 and reaches **end-of-life on 2029-04-30**. The latest release is v26.15.0 (2026-12-07). Node 24 ("Krypton") moved to maintenance on 2026-10-20 and reaches EOL on 2028-04-30. Node 22 reaches EOL on 2027-04-30. Sources: https://github.com/nodejs/Release/blob/main/schedule.json and https://nodejs.org/dist/index.json.
- **Docker:** the official `node:26-trixie-slim` (Debian 13), `node:26-bookworm-slim` and `node:26-alpine` tags are all multi-arch and include `linux/amd64` and `linux/arm64/v8` (Docker Hub tag API, https://hub.docker.com/_/node). Use the Debian slim images (glibc) to keep native-module prebuilds simple. musl prebuilds also exist for argon2 and the FSRS binding.
- **Why Node 26 matters for us:** ts-fsrs v6 and the FSRS binding require Node ≥24, helmet 9 requires ≥22, pg-boss ≥22.12, graphile-worker ≥22.18, and Prisma 8 RCs ≥22.18 or ≥24.11. Node 26 meets all of them.

### 2. Express

- **Current version is 5.3.0 (2026-10-09).** Express 5.x is `ACTIVE` with an open-ended support date. 4.x is in `MAINTENANCE` until December 2027. Express 5 needs Node ≥18. Source: https://expressjs.com/en/support/.
- **Async error handling:** in Express 5, handlers and middleware that return a Promise call `next(err)` automatically when the Promise rejects or throws. `async` handlers need no wrapper (you can drop `express-async-errors` and `asyncHandler`). Sources: https://github.com/expressjs/expressjs.com/blob/main/src/content/docs/en/5x/guide/error-handling.mdx and the "Rejected promises handled from middleware and handlers" section of https://expressjs.com/en/guide/migrating-5.html.
- **Gotchas:**
  - Path syntax changed (path-to-regexp v8). Wildcards must be named: `/*splat`, not `*`. Optional segments use braces, e.g. `{/:x}`. Better Auth's Express guide shows `app.all("/api/auth/*splat", toNodeHandler(auth))` for v5.
  - Several deprecated signatures were removed: `res.send(status)`, `res.json(obj, status)`, `req.param()`, `app.del()` and `res.redirect('back')`.
  - `express.urlencoded` now defaults `extended` to false.
  - `req.body` is `undefined` until a body parser runs.
  - Codemods are available. See the migration guide.
  - Better Auth must be mounted **before** `express.json()`.
- **Verdict:** Express 5 is a sound, actively supported choice. Add Zod validation middleware, a central error handler and pino-http.

### 3. PostgreSQL

- **The current major version is PostgreSQL 19 (19.0, released 2026-11-19).** The latest minors of the supported majors are 18.7, 17.12, 16.16 and 15.20. 14 reached EOL on 2026-11-12. Source: https://www.postgresql.org/support/versioning/.
- **Docker:** official `postgres:18*` and `postgres:19*` tags (Debian and Alpine) are published for `amd64`, `arm64/v8`, `arm/v7` and others (Docker Hub tag API, https://hub.docker.com/_/postgres).
- **Recommendation:** use **`postgres:18` (18.7)** now. It is a year old, every tool listed here supports it, and it is supported until November 2030. Move to 19 after 19.1 or 19.2 (around February/May 2027), once the ORM and pg-boss have tested against it. Pin the major in the image tag (`postgres:18-bookworm` or `postgres:18-trixie`). A major upgrade needs `pg_upgrade` or dump/restore.
- **Docker volume note:** the PG 18+ images changed the default data path. The image documentation recommends mounting `/var/lib/postgresql`, not `.../data`. Check the "PGDATA" notes on the image page before writing compose files: https://hub.docker.com/_/postgres.

### 4. ORM: Prisma vs Drizzle

**Status as of today**
- **Prisma:** the stable line is **7.10.1**. Prisma 7.0 made these changes:
  - The Rust-free ("query compiler") TypeScript/ESM client `prisma-client` is the default.
  - Driver adapters are **mandatory**: `new PrismaClient({ adapter: new PrismaPg({ connectionString }) })`.
  - `prisma.config.ts` is **required** for migrate and introspect. The datasource `url` moved there.
  - The generated client **must have an `output` path**, e.g. `../src/generated/prisma`, and is imported from that path rather than `@prisma/client`.
  - `prisma migrate` and `postinstall` no longer run `generate` or `seed` automatically.

  Source: https://github.com/prisma/prisma/releases/tag/7.0.0.
  - **Red flag:** on npm, `prisma@latest` currently resolves to **`8.0.0-rc.43`** while `@prisma/client@latest` is `7.10.1`, so `npm i -D prisma` without a version installs a mismatched RC. Prisma 8 is a large rework (the repo moved to `prisma/orm`, with a new "contract"/migration-ledger model and AI-agent "upgrade skills") and was still churning through RCs with breaking upgrade steps in December 2026. Sources: https://github.com/prisma/prisma/releases (v8.0.0-rc.28 notes), https://www.npmjs.com/package/prisma?activeTab=versions.
  - `@prisma/engines@7.10.1` still has a `postinstall` that runs `@prisma/fetch-engine`, so the CLI still downloads a native schema engine for migrations. Linux arm64 is supported, but this adds a binary download step in Docker builds. Source: https://registry.npmjs.org/@prisma/engines/7.10.1.
  - Better Auth's peer range only covers Prisma `^5 || ^6 || ^7`, not 8 (better-auth 1.7.30 `peerDependencies`).
- **Drizzle:** stable **0.45.4** (drizzle-kit 0.31.11). **v1 is at 1.0.0-rc.6** (2026-11-20). The docs site now targets v1 (`npm i drizzle-orm@rc`) and its progress badge shows "v1.0 99.6%". It has an upgrade guide covering conversion of existing migration folders and Relational Queries v1 → v2. Sources: https://github.com/drizzle-team/drizzle-orm/releases, https://orm.drizzle.team/docs/upgrade-v1.
  - In v1, Zod schema generation is **built in**: `import { createSelectSchema, createInsertSchema } from 'drizzle-orm/zod'` (https://orm.drizzle.team/docs/zod). On 0.45.x, use `drizzle-zod@0.8.3` (peer `zod ^3.25 || ^4`).
  - Drizzle RCs still contain breaking changes. rc.6 changed driver codecs and timestamp serialization (https://github.com/drizzle-team/drizzle-orm/releases/tag/v1.0.0-rc.6), so pin exact versions.

**Comparison**

| Criterion | Prisma 7.10 | Drizzle (1.0 RC / 0.45) |
|---|---|---|
| Type safety | Excellent, from generated client | Excellent, inferred from TS schema; no codegen step |
| Migrations | `prisma migrate dev/deploy`; SQL files; shadow DB; needs `prisma.config.ts` | `drizzle-kit generate` → plain SQL files + `migrate`; `push` for prototyping; custom SQL migrations supported |
| JSONB | `Json` type, untyped on the TS side unless you add extensions or typed JSON generators | `jsonb().$type<T>()`, typed at compile time |
| Raw SQL for aggregate stats | `$queryRaw` / TypedSQL (`.sql` files) | `sql` template tag mixed into the query builder, `db.execute(sql...)`; very natural for `GROUP BY`, `date_trunc`, window functions |
| Enums | Native Prisma enums → PG enums | `pgEnum()` → PG enums; also usable with `z.enum` via drizzle zod |
| arm64 / Pi footprint | The query engine binary is gone in 7 (TS query compiler + `pg` adapter), but the CLI still fetches a native schema engine for migrations; larger dependency tree (`@prisma/dev`, studio-core, mysql2 and postgres pulled in by CLI) | Pure TS, no binaries, small runtime; uses `pg` or `postgres` driver |
| Testing with real Postgres | Fine (Testcontainers or docker compose + `migrate deploy`) | Fine (same); migrations are plain SQL, easy to apply in test setup |
| Monorepo | Generated client in `src/generated` must be built or generated per package; `generate` must be run explicitly | Schema is ordinary TS and can live in `packages/db` and be imported by API and shared packages |
| Zod integration | Third-party generators (e.g. prisma-zod-generator) | First-party: `drizzle-orm/zod` (v1) / `drizzle-zod` (0.x) |
| Better Auth adapter | Yes (`@prisma/client` ^7) | Yes (`drizzle-orm ^0.45.2 || >=1.0.0-rc.1`) |

**Recommendation: Drizzle ORM.**
- It has no native engines, a small footprint on a Pi, SQL-first migrations and first-class raw SQL for statistics.
- `jsonb().$type<T>()` gives typed JSONB.
- It has built-in Zod schemas that fit the shared-Zod monorepo.
- Better Auth supports it officially.

Version choice:
- Start on **`drizzle-orm@1.0.0-rc.6` + `drizzle-kit@1.0.0-rc.6`, pinned exactly**. The docs target v1, and starting on 0.x means converting migration history later.
- If the team wants only "latest"-tagged stable releases, use 0.45.4 + drizzle-kit 0.31.11 + drizzle-zod 0.8.3 and plan the v1 upgrade.

Avoid Prisma for now because of the 8.0 RC churn and the `prisma@latest` mismatch. If Prisma is chosen anyway, pin `prisma@7.10.1` and `@prisma/client@7.10.1`.

### 5. Authentication

**(a) Better Auth 1.7.30**: framework-agnostic TS auth library, very active (1.8 in beta). Source: https://github.com/better-auth/better-auth/releases.
- **Email and password** are built in. **Default hash is scrypt**. You can plug in your own hasher through `emailAndPassword.password: { hash, verify }`. The official docs show an `@node-rs/argon2` Argon2id example. Their example parameters (64 MiB, t=3, p=4) are heavy for a Pi, so use OWASP's minimums instead. Sources: https://github.com/better-auth/better-auth/blob/main/docs/content/docs/authentication/email-password.mdx and https://github.com/better-auth/better-auth/blob/main/docs/content/docs/reference/security.mdx.
- **Database sessions:** a `session` table holds an opaque token cookie. Defaults are `expiresIn` 7d, sliding `updateAge` 1d, and `freshAge` (default 1 day) for sensitive operations. Available calls:
  - `revokeSession`, `revokeOtherSessions` and `revokeSessions` ("sign out everywhere").
  - `changePassword({ revokeOtherSessions: true })`, which runs in a transaction.

  Leave `cookieCache` **off** so revocation takes effect immediately; the docs warn that revoked sessions stay valid until the cache cookie expires. Source: https://github.com/better-auth/better-auth/blob/main/docs/content/docs/concepts/session-management.mdx.
- **Admin plugin:**
  - Roles (`admin`/`user`, plus custom access control).
  - `createUser`, `setRole`, `setUserPassword`, ban/unban.
  - `listUserSessions` and `revokeUserSessions`, impersonation.

  Source: https://github.com/better-auth/better-auth/blob/main/docs/content/docs/plugins/admin.mdx.
- **Invite-only registration:** there is **no built-in invite-code plugin** (the organization plugin's invitations are org-membership invites). Implement it with a `hooks.before` on `/sign-up/email` that checks and consumes a single-use, expiring code from your own `invite_code` table (the hooks docs show this pattern for restricting sign-up). Alternatively, set `disableSignUp: true` and create users through your own invite-redemption endpoint that calls `auth.api` or the admin `createUser`. Make the code consumption atomic (`UPDATE ... WHERE used_at IS NULL AND expires_at > now() RETURNING`). Sources: https://github.com/better-auth/better-auth/blob/main/docs/content/docs/concepts/hooks.mdx and email-password.mdx (`disableSignUp`).
- **Express:** `toNodeHandler(auth)` and `fromNodeHeaders()`. **ESM only (CommonJS not supported).** Mount it before `express.json()`. Source: https://github.com/better-auth/better-auth/blob/main/docs/content/docs/integrations/express.mdx.
- **Adapters:** Drizzle (the `auth` CLI generates the schema, then `drizzle-kit generate`), Prisma, Kysely and pg. Source: https://github.com/better-auth/better-auth/blob/main/docs/content/docs/adapters/drizzle.mdx.
- **Google OAuth later:** it is a social provider in the config, so adding it later is cheap.
- **Built-in security:**
  - Origin validation against `trustedOrigins`.
  - Non-simple-request requirement (JSON content type).
  - `SameSite=Lax` cookies by default.
  - Fetch Metadata checks for login CSRF.
  - A built-in rate limiter with `storage: "database"`.
  - Secret rotation.

  These checks apply only to requests that go through `auth.handler`. Your own Express routes need their own CSRF and origin check. Sources: https://github.com/better-auth/better-auth/blob/main/docs/content/docs/reference/security.mdx and https://github.com/better-auth/better-auth/blob/main/docs/content/docs/concepts/rate-limit.mdx.

**(b) Lucia**: the npm package (`lucia@3.2.2`) is deprecated ("deprecated on March 2025"). The repository now points to a single-file reference implementation (`code/auth_session.ts`) and to the "Auth Book" (formerly the Copenhagen Book) at https://auth.pilcrowonpaper.com. Sources: https://github.com/lucia-auth/lucia and https://www.npmjs.com/package/lucia. This approach is good if you want full control with no dependency, but you implement sessions, rate limiting, password reset and OAuth yourself. (`@oslojs/crypto` also shows as deprecated on npm.)

**(c) Passport.js 0.7.0** (published 2023-11-27): a strategy framework only, with no user or session model. It relies on express-session and is effectively in low-maintenance mode. Source: https://www.npmjs.com/package/passport.

**(d) express-session 1.19.0 + connect-pg-simple 10.0.0** (connect-pg-simple last released 2024-09). Server-side Postgres sessions and `req.session.regenerate()` for rotation work. You still have to build registration, roles, "sign out everywhere" (sessions are not indexed by user unless you add that), password change and so on yourself. Sources: https://www.npmjs.com/package/express-session and https://www.npmjs.com/package/connect-pg-simple.

**Recommendation: Better Auth 1.7.x with the Drizzle adapter, Argon2id via a custom `password.hash/verify`, the admin plugin for roles, and an invite-code `before` hook.** It meets every requirement:
- Postgres-backed opaque sessions.
- HTTP-only, Secure, SameSite cookies.
- A new session token on each sign-in (no fixation).
- Revoke-all and revoke-on-password-change.
- `freshAge` for sensitive operations.
- Rate limiting.
- An OAuth path for later.

It also does so with far less custom security code than (b) or (d). OWASP's session guidance (≥64 bits of CSPRNG entropy, renew the ID on privilege change) is met by these defaults; see https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html. Caveats:
- Better Auth is ESM-only.
- Keep `cookieCache` disabled.
- Pin the minor version because it releases frequently.

### 6. Argon2id in Node

- **`@node-rs/argon2` 2.2.2** (Rust via napi-rs). `optionalDependencies` include `linux-arm64-gnu`, `linux-arm64-musl`, `linux-x64-gnu/musl` and `linux-arm-gnueabihf`: prebuilt, with no node-gyp and no postinstall. Better Auth's docs use it. Sources: https://www.npmjs.com/package/@node-rs/argon2 and https://github.com/napi-rs/node-rs.
- **`argon2` 0.45.3** (C reference implementation via node-addon-api) has prebuilt binaries for Ubuntu 22.04 x64/ARM64 (ARM64 since v0.28.2) and Alpine x64/ARM64. Otherwise it falls back to node-gyp. Source: https://github.com/ranisalt/node-argon2#prebuilt-binaries.
- **OWASP (current Password Storage Cheat Sheet):** use Argon2id with **at least m=19456 KiB (19 MiB), t=2, p=1**. Equivalent alternatives:
  - m=47104 (46 MiB), t=1
  - m=12288, t=3
  - m=9216, t=4
  - m=7168, t=5

  Benchmark on the target hardware. Source: https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html.
- **Recommendation:** `@node-rs/argon2@2.2.2` with `{ algorithm: Argon2id (2), memoryCost: 19456, timeCost: 2, parallelism: 1 }`, or 46 MiB with t=1 if a Pi 5 benchmark allows. Either library works on arm64. @node-rs avoids node-gyp entirely.

### 7. CSRF, helmet, rate limiting, CORS

- **OWASP CSRF Prevention Cheat Sheet (current):**
  - Use framework-built-in protection if available, otherwise tokens.
  - Stateful apps should use the **synchronizer token pattern**. Stateless apps can use a **signed double-submit cookie**.
  - "If your software targets only modern browsers, you may rely on **Fetch Metadata** headers (`Sec-Fetch-Site`) together with fallback options." An Origin/Referer fallback is **mandatory** with Fetch Metadata.
  - API-driven sites can use **custom request headers**.
  - SameSite cookies are defense in depth, not the only control.

  Source: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html.
- **`csurf` is deprecated and archived** (npm deprecation message; last release 2020). Source: https://www.npmjs.com/package/csurf. The maintained alternative is **`csrf-csrf` 4.1.0** (signed double-submit). Source: https://www.npmjs.com/package/csrf-csrf.
- **Recommended for this SPA (same-origin, served behind one host):**
  - Session cookie `HttpOnly; Secure; SameSite=Lax` (or Strict), host-only, ideally the `__Host-` prefix.
  - A small middleware on all state-changing `/api/*` routes that:
    - rejects `Sec-Fetch-Site` values other than `same-origin`/`none`;
    - falls back to an exact `Origin` (else `Referer`) match against an allow-list;
    - requires `Content-Type: application/json` (no "simple" requests).
  - Better Auth already applies the same model on its own routes.
  - Add `csrf-csrf` only if you must support old browsers or form posts. No GET mutations.
- **helmet 9.0.0** (2026-12-08): needs Node 22+. Breaking changes: CSP directive values must be string/array/Set, HSTS max-age is capped, and an empty Referrer-Policy is rejected. Source: https://github.com/helmetjs/helmet/blob/main/CHANGELOG.md.
- **express-rate-limit 8.7.6.** For one API process, MemoryStore is fine. Community Postgres stores exist (e.g. `@acpr/rate-limit-postgresql` 1.4.1), but their last release was 2024-03, which counts as stale. Better Auth's own limiter can store in the DB (`rateLimit.storage: "database"`). Sources: https://www.npmjs.com/package/express-rate-limit, https://www.npmjs.com/package/@acpr/rate-limit-postgresql, and the Better Auth rate-limit doc above. Set `app.set('trust proxy', 1)` behind a reverse proxy.
- **CORS (`cors` 2.8.6):** if the SPA is served from the same origin as the API, **do not enable CORS at all**. Otherwise use an explicit origin allow-list with `credentials: true`, never `*` with credentials. Sources: https://www.npmjs.com/package/cors and the Better Auth Express guide.

### 8. Logging, OpenAPI, Zod

- **pino 10.4.0 + pino-http 11.0.0** (pino-http 11 depends on `pino ^10`). Use `redact` for cookies, auth headers and API keys. Sources: https://www.npmjs.com/package/pino and https://www.npmjs.com/package/pino-http.
- **Zod 4.6.7.**
  - In 4.x, `import * as z from "zod"` is Zod 4.
  - `"zod/v4"` and `"zod/v4/core"` are permanent subpaths. `"zod/v3"` is the legacy copy.
  - Zod 3 is "functionally end-of-life".
  - Application code should import from `"zod"`. Library-style shared packages may target `"zod/v4/core"`.

  Source: https://zod.dev/library-authors. Zod 4 has native **`z.toJSONSchema()`** and `.meta()` metadata (https://zod.dev/json-schema).
- **OpenAPI:**
  - `@asteasolutions/zod-to-openapi` 9.2.0 (peer `zod ^4`, released 2026-12-12) uses the registry pattern (`registry.registerPath`, `OpenApiGeneratorV31`). It is mature and widely used. Source: https://www.npmjs.com/package/@asteasolutions/zod-to-openapi.
  - `zod-openapi` 6.0.3 (samchungy; peer `zod ^4`, Node ≥22.14) uses Zod 4's native `.meta()` and JSON Schema conversion, with a document-object `createDocument()` API. Source: https://www.npmjs.com/package/zod-openapi.
  - Both support Zod 4. **Recommendation: `zod-openapi` 6.x.** It builds on Zod 4's native metadata and JSON Schema support, so shared schemas need no registry wrapper. Choose zod-to-openapi only if you prefer the registry style.

### 9. Background jobs without extra infrastructure

- **pg-boss 12.41.0** (2026-12-04):
  - Requires Node ≥22.12 and PostgreSQL ≥13.
  - Uses `SKIP LOCKED`.
  - Features: retries with exponential backoff, dead-letter queues, cron/RRULE schedules, priorities, deferral; a dashboard package exists.
  - Releases are frequent.

  Source: https://github.com/timgit/pg-boss.
- **graphile-worker 0.18.1** (2026-12-01): Node ≥22.18, LISTEN/NOTIFY low latency, cron. Still pre-1.0, and its sponsorship model is noted in the README. Source: https://github.com/graphile/worker.
- **Recommendation: pg-boss 12.x.** It is a plain Node API, independent of any ORM, with its own schema (`pgboss`). It covers imports, AI generation and lexicon import with retry and DLQ. Run workers in the API process on the Pi, or as a second container from the same image.

### 10. FSRS scheduler: ts-fsrs 6.0.1

- **Version and engine:** `ts-fsrs@6.0.1` (2026-11-22). **Requires Node ≥24.** Source: https://github.com/open-spaced-repetition/ts-fsrs.
- **Algorithm:**
  - v6 supports FSRS-3, 4, 4.5, 5, 6 and **7**. **`DefaultScheduler()` defaults to FSRS-7.**
  - FSRS-7 uses 34 weights, a dual-trace memory state (`stability`, `stabilityFast`, `difficulty`) and fractional days.
  - ts-fsrs v5 implemented FSRS-6 (21 weights).

  Sources: https://github.com/open-spaced-repetition/ts-fsrs/blob/main/packages/fsrs/README.md and https://open-spaced-repetition.github.io/ts-fsrs/guide/model/.
- **API change, important:** the v5 API names in the brief (`createEmptyCard`, `fsrs(params).repeat/next`, `generatorParameters`, `request_retention`, `enable_fuzz`, `enable_short_term`, `learning_steps`) are **legacy in v6**. The migration guide says not to use them in new code (https://open-spaced-repetition.github.io/ts-fsrs/guide/migration). The v6 equivalents are:

| v5 (legacy) | v6 |
|---|---|
| `generatorParameters({request_retention, enable_fuzz, enable_short_term, learning_steps})` + `fsrs(p)` | `await DefaultScheduler({ version:'FSRS-7', desiredRetention:0.9, enableFuzz, enableShortTerm, learningSteps:['1m','10m'], relearningSteps:['10m'], maximumInterval, weights })` or `defineScheduler({model, chrono}).use(...).create({config})` |
| `createEmptyCard(now)` | `scheduler.newCard({ now, cardId })` |
| `f.repeat(card, now)` (all 4 outcomes) | `scheduler.preview({ card, now })`, which iterates `{ grade, card, revlog }` for Again/Hard/Good/Easy. **Use this to show the next interval on each rating button.** |
| `f.next(card, now, rating)` | `scheduler.review({ card, grade, now })` → `{ card, revlog }` (immutable; persist both) |
| `f.rollback(card, log)` | **`scheduler.rollback({ card, revlog })`**, an exact undo using the pre-review `dueAt` and `lastReviewAt` stored in the v6 revlog |
| `f.reschedule(...)` | **`new Reschedule(scheduler).replay(history)`** rebuilds the memory state from review logs without changing due dates. `.reschedule({ history, initialCard })` replays the full policy and may change due dates. |
| `f.forget(card, now, reset)` | `scheduler.forget({ card, now })` (+ `clearStatsOnForget` config) |
| `get_retrievability` | `scheduler.model.forgettingCurve(card, scheduler.chrono.difference(card.lastReviewAt, now))` |

- **Undo:** yes, through `rollback`. Store the full v6 `revlog`, which contains `lastReviewAt`, `dueAt` and `reviewTime`.
- **Recompute from logs:** yes, through `Reschedule.replay()` (memory only) or `.reschedule()` (full). This works only from complete history since card creation or the last reset. Keep the review log append-only and treat it as the source of truth.
- **Determinism:** the fuzzing middleware is **seeded from `cardId` + review count**, so results are reproducible. `createSchedulerFuzzingMiddleware()` accepts a custom RNG. Source: https://github.com/open-spaced-repetition/ts-fsrs/blob/main/docs/src/en-US/guide/middleware/built-in.mdx. Use stable card IDs, such as the DB UUID.
- **Other notes:**
  - `DefaultScheduler()` is async, so use top-level await or a factory (ESM).
  - Persist the model version and weights with each card or user (FSRS-6 and FSRS-7 states are not interchangeable).
  - Use `fractionalDays: true` for FSRS-7.
  - The leech middleware is opt-in.

### 11. FSRS parameter optimizer

- **`@open-spaced-repetition/binding` 0.6.3** (2026-11-25; fsrs-rs via napi-rs; part of the ts-fsrs monorepo). Requires Node ≥24. **The README labels it a "public beta" whose API may change.**
  - Prebuilt `optionalDependencies` include **`binding-linux-arm64-gnu`, `binding-linux-arm64-musl`**, linux-x64 gnu/musl, darwin and win32, plus `wasm32-wasi` and `wasm32-wasip1` fallbacks.
  - API:
    - `convertCsvToFsrsItems(csv, nextDayStartsAt, timezone, modelVersion)`
    - `await computeParameters(items, { enableShortTerm, modelVersion: 'FSRS-7'|'FSRS-6', numRelearningSteps, timeout, progress })`
    - `evaluateWithTimeSeriesSplits`
    - `computeOptimalSteps` (FSRS-6 decay only)
    - `FSRSBindingItem` / `FSRSBindingReview` to build items directly from DB rows.

  Sources: https://github.com/open-spaced-repetition/ts-fsrs/blob/main/packages/binding/README.md and https://registry.npmjs.org/@open-spaced-repetition/binding/0.6.3.
- **Minimum data:** in fsrs-rs, fewer than **8** training items returns the default parameters. Fewer than **64** items (`MIN_ITEMS_TO_TRAIN`) initialises only the first-review stabilities, with no full training. Full optimisation needs at least 64 items, where each item is a review with its preceding history. Source: https://github.com/open-spaced-repetition/fsrs-rs/blob/main/src/training.rs. In practice, gate the "optimise" button on a few hundred reviews and use `evaluateWithTimeSeriesSplits` to compare against defaults before adopting new weights.
- Run it in a pg-boss job; it is CPU-bound but runs as a native background task.
- **Alternatives:**
  - `fsrs-browser` 6.6.0 (WASM, last published 2026-06-13): https://www.npmjs.com/package/fsrs-browser
  - The binding's own WASI build (`@open-spaced-repetition/binding-wasm32-wasi`), for training in a browser Worker. It needs COOP/COEP headers.
  - The legacy `fsrs-rs-nodejs` 0.10.0: https://github.com/open-spaced-repetition/fsrs-rs-nodejs

  Prefer the binding, because it shares model versions with ts-fsrs.

### 12. Encryption at rest for provider API keys

- **AES-256-GCM** with Node's built-in `crypto` is consistent with OWASP: use AES with a 256-bit key in an authenticated mode, GCM first. Source: https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html.
- Practice:
  - Use `crypto.createCipheriv('aes-256-gcm', key, iv)` with a **fresh random 12-byte IV per encryption** (never reuse an IV with a key).
  - Store `version|iv|authTag|ciphertext`.
  - Call `setAuthTag` before `decipher.final()`.
  - Bind the row with AAD, e.g. `userId` + provider.

  Source: https://nodejs.org/api/crypto.html#cryptocreatecipherivalgorithm-key-iv-options.
- The key is 32 random bytes from env (base64), validated at startup, and never logged (pino `redact`). Keep it out of the DB and backups.
- **Rotation:** store a key ID or version with each ciphertext. Support a keyring env (`ENC_KEYS=v2:...,v1:...`, current = first). Decrypt with any key and re-encrypt lazily on write or with a pg-boss job. Have the rotation code ready *before* it is needed, and respect GCM's per-key IV and usage limits (OWASP Cryptographic Storage cheat sheet: "Key Lifetimes and Rotation", NIST SP 800-38D). Better Auth uses the same lazy re-encryption approach for its own secret rotation (security reference above).

### Red flags summary

1. `npm i prisma` currently installs **8.0.0-rc.43** (tagged latest) while `@prisma/client` is 7.10.1. Avoid this, or pin 7.10.1.
2. Drizzle v1 is still an RC, and rc.6 included breaking changes. Pin exact versions, or use 0.45.4 stable.
3. ts-fsrs v6 changed the whole API and defaults to **FSRS-7**. Tutorials using `createEmptyCard`/`fsrs().repeat` are legacy. It requires Node ≥24.
4. The FSRS optimizer binding is a **public beta**.
5. Better Auth is ESM-only, has no built-in invite codes, and its `cookieCache` delays revocation. Its CSRF and origin checks protect only `/api/auth/*`, so your own routes need their own checks.
6. `csurf`, `lucia` and `@oslojs/crypto` are deprecated on npm. `passport` and `connect-pg-simple` have had no releases since 2023/2024.
7. Postgres 19.0 is three weeks old. Use 18 for now.


---

## AI providers and import formats

_Researched 2026-12-13. Versions come from `npm view`/`npm pack` run that day. Prices come from the official pricing pages, which the scraper had cached on 2026-12-13. Model IDs and prices change often, so keep them in config, not code._

---

### A1. Google Gemini

**SDK**
| Package | Version | Status |
|---|---|---|
| `@google/genai` | **3.9.0** (published 2026-12-10) | The official, unified SDK. Needs **Node ≥ 22** from 3.0.0 on ([npm](https://www.npmjs.com/package/@google/genai), [repo](https://github.com/googleapis/js-genai)) |
| `@google/generative-ai` | 0.24.1 (last published 2025-04) | **Deprecated.** The README says "[Deprecated] … support … will permanently end on August 31st, 2025" ([npm](https://www.npmjs.com/package/@google/generative-ai)) |

- Runtime dependencies of `@google/genai`: `google-auth-library`, `protobufjs`, `ws`, `p-retry`. Unpacked size is about 14 MB ([npm](https://www.npmjs.com/package/@google/genai)).
- **API shift:** the README now says "**Use the Interactions API for new code.** `ai.interactions.create()` is the standard interface… `ai.models.generateContent()` is the legacy API and remains fully supported" ([README](https://github.com/googleapis/js-genai#readme)). The docs' examples use `interactions.create({ model, input, response_format: { type: "text", mime_type: "application/json", schema } })` and read `interaction.output_text` ([structured output docs](https://ai.google.dev/gemini-api/docs/structured-output)).

**Structured output**
- `generateContent` config (from the SDK 3.9.0 typings): `responseMimeType: "application/json"` plus either `responseSchema` (Google's OpenAPI-subset `Schema` type) or **`responseJsonSchema` (`unknown`, which takes plain JSON Schema)**. Supported keywords: `$id, $defs, $ref, $anchor, type, format, title, description, enum, items, prefixItems, minItems, maxItems, minimum, maximum, anyOf, oneOf (treated as anyOf), properties, additionalProperties, required` ([js-genai types](https://github.com/googleapis/js-genai/blob/main/src/types.ts)).
- **Zod 4 works.** The docs say the "SDKs allow defining schemas using … Zod (JavaScript)". `z.toJSONSchema()` (Zod 4.6.7; targets draft-2020-12 by default, or draft-07 / openapi-3.0) can go straight into `responseJsonSchema` / `response_format.schema` ([Gemini docs](https://ai.google.dev/gemini-api/docs/structured-output), [Zod JSON Schema](https://zod.dev/json-schema)).
- Constrained decoding does **not** enforce some keywords. The API silently strips `minLength/maxLength`, `minProperties/maxProperties`, `uniqueItems` and `contains`. `minItems/maxItems` are enforced. A schema that is too complex gets `400 INVALID_ARGUMENT`. Always re-validate the output with Zod `.parse()` ([docs §Limitations](https://ai.google.dev/gemini-api/docs/structured-output#limitations)).

**Current models and paid-tier prices (USD per 1M tokens)** ([pricing](https://ai.google.dev/gemini-api/docs/pricing))
| Model ID | Use | Input | Output | Free tier? |
|---|---|---|---|---|
| `gemini-3.1-flash-lite` | cheapest current text model | $0.25 | $1.50 | yes |
| `gemini-3.5-flash-lite` | cheap text | $0.30 | $2.50 | yes |
| `gemini-2.5-flash-lite` | legacy, very cheap | $0.10 | $0.40 | yes. Not deprecated, but "requires prior Gemini 2.5 model usage" ([deprecations](https://ai.google.dev/gemini-api/docs/deprecations)) |
| `gemini-3.8-flash` | stronger Flash | $0.75 → **$1.50 from 2027-01-01** | $3.75 → **$7.50** | yes |
| `gemini-4-hydrogen` | default in the SDK examples | $1.50 | $7.50 | yes |

**Image generation** (paid only; the free tier is "Not available" for all image models) ([pricing](https://ai.google.dev/gemini-api/docs/pricing))
| Model ID | Price per image (Standard) |
|---|---|
| `gemini-3.1-flash-lite-image` ("Nano Banana 2 Lite") | **$0.0336 per 1K image** ($30/1M image tokens; 1,120 tokens per image) |
| `gemini-nano-banana-2.1` | $0.0336 (1K), $0.0504 (2K), $0.113 (4K) |
| `gemini-3.1-flash-image` (Nano Banana 2) | $0.045 (0.5K), $0.067 (1K) |
| `gemini-3-pro-image` (Nano Banana Pro) | $0.134 (1K/2K) |
| `gemini-2.5-flash-image` | $0.039. **Deprecated, shuts down 2027-03-15** |

Imagen no longer appears on the Gemini API pricing page. Batch pricing for image output is half the Standard price.

**Free tier**
- Free input and output tokens on the Flash and Flash-Lite models. On the free tier, **"Content used to improve our products": Yes** ([pricing](https://ai.google.dev/gemini-api/docs/pricing)).
- Per-model RPM/TPM/RPD for the Flash text models are **no longer published**. Check them in AI Studio ([rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)).
- Limits apply per project, not per key. RPD resets at midnight Pacific time. Exceeding a limit returns `429 RESOURCE_EXHAUSTED`, which also covers spend-based limits (Tier 1: $10 per 10 minutes) ([rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)).

**Usage fields**
- `generateContent`: `response.usageMetadata.{promptTokenCount, candidatesTokenCount, thoughtsTokenCount, totalTokenCount}`.
- Interactions API: `interaction.usage.{total_input_tokens, total_output_tokens, total_thought_tokens, total_cached_tokens, total_tokens}` (SDK 3.9.0 typings, [README](https://github.com/googleapis/js-genai#readme)).
- Thinking tokens are billed as output ("Output price (including thinking tokens)").

**Test connection:** `ai.models.list()`, or REST `GET https://generativelanguage.googleapis.com/v1beta/models` with the `x-goog-api-key` header. This costs no tokens. A 1-token `generateContent` call also proves that the chosen model is reachable.

**Errors:** a single `ApiError extends Error` with `.status` (HTTP code) and `.message` ([README §Error Handling](https://github.com/googleapis/js-genai#error-handling), [errors.ts](https://github.com/googleapis/js-genai/blob/main/src/errors.ts)). Retry on 429, 500, 503 and 504.

**Red flag:** Google **silently re-routes deprecated model IDs**. For example, `gemini-2.5-flash` now routes to `gemini-3.5-flash-lite` and is billed at that model's rates, and `gemini-4-argon` routes to `gemini-4-carbon` from 2026-12-15 ([deprecations](https://ai.google.dev/gemini-api/docs/deprecations), [pricing](https://ai.google.dev/gemini-api/docs/pricing)). Log the `modelVersion`/model returned in each response, not only the ID you requested.

---

### A2. Anthropic Claude

- **SDK:** `@anthropic-ai/sdk` **1.20.0** (2026-12-10). Optional peer dependency: `zod ^3.25 || ^4`. Unpacked size is about 32 MB ([npm](https://www.npmjs.com/package/@anthropic-ai/sdk)). Defaults: `maxRetries = 2`; `timeout` in ms, and timeouts are retried too (`client.d.ts`).
- **Structured outputs (recommended, GA):** set `output_config.format = { type: "json_schema", schema }`. In TS, `client.messages.parse({... output_config: { format: zodOutputFormat(Schema) } })` returns `parsed_output`. The helper imports `zod/v4`, so it is Zod 4 native. `jsonSchemaOutputFormat()` exists for raw schemas ([docs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)). Strict tool use (`strict: true`) is the alternative ([strict tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/strict-tool-use)).
- **Schema limits** (unsupported features return 400):
  - No recursive schemas, no `oneOf` (use `anyOf`), no numeric `minimum/maximum`, no `minLength/maxLength`.
  - `minItems` accepts only 0 or 1.
  - `additionalProperties` must be `false`.
  - The SDK helpers move unsupported constraints into descriptions.
  - The first use of a schema adds grammar-compile latency; the compiled grammar is cached for 24 h.
  - Check `stop_reason: "refusal"`.

  ([docs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs#json-schema-limitations))
- **Models and prices (per MTok)** ([models](https://platform.claude.com/docs/en/about-claude/models/overview), [pricing](https://platform.claude.com/docs/en/about-claude/pricing))

| ID | Input | Output | Notes |
|---|---|---|---|
| `claude-haiku-5-5` | **$0.10** (prompts ≤100k tokens) / $0.50 (>100k) | $0.50 / $2.50 | fastest; best fit for card enrichment |
| `claude-sonnet-5-5` | $2 | $10 | |
| `claude-opus-5-5` | $4 | $20 | |
| `claude-fable-5-2` | $8 | $40 | |

  - There is **no free tier and no free credits** ([pricing FAQ](https://platform.claude.com/docs/en/about-claude/pricing)).
- **Usage fields:** `usage.{input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens, service_tier, …}` (SDK `Usage` type).
- **Test connection:** `GET /v1/models` (`client.models.list()`) ([Models API](https://platform.claude.com/docs/en/api/models/list)).
- **Errors:** `RateLimitError` (429), `OverloadedError` (529), `InternalServerError`, `APIConnectionTimeoutError` (`core/error.d.ts`).
- **No image generation.** Claude models take text and image input but have no image-output endpoint ([models overview](https://platform.claude.com/docs/en/about-claude/models/overview)). The adapter must report `capabilities.imageGeneration = false`.

---

### A3. OpenAI

- **SDK:** `openai` **7.74.0** (2026-12-12). Needs Node ≥ 22. Optional peer dependency: `zod ^3.25 || ^4`. Unpacked size is about 37 MB ([npm](https://www.npmjs.com/package/openai)).
- **Responses API vs Chat Completions:** "While Chat Completions remains supported, **Responses is recommended for all new projects**" ([migration guide](https://developers.openai.com/api/docs/guides/migrate-to-responses)).
- **Structured outputs:**
  - Call `client.responses.parse({ text: { format: zodTextFormat(Schema, "name") } })`, imported from `openai/helpers/zod`. `zodResponseFormat` is the Chat Completions equivalent. The helper typings accept a generic `ZodTypeLike`, and the peer range includes Zod 4.
  - Strict mode rules: **every field must be `required`**, `additionalProperties: false`, at most 5,000 properties, at most 10 levels of nesting. Recursive schemas and `$defs` are supported. Handle refusals.

  ([structured outputs guide](https://developers.openai.com/api/docs/guides/structured-outputs))
- **Text models (Standard, per 1M tokens)** ([pricing](https://developers.openai.com/api/docs/pricing))

| ID | Input | Output | Cached input |
|---|---|---|---|
| `gpt-6-luna` | $0.10 | $0.50 | $0.01 |
| `gpt-6.1-terra` | $1.00 | $5.00 | $0.05 |
| `gpt-6.2-sol` | $2.00 | $10.00 | $0.10 |
| `gpt-6.3-astra` | $8.00 | $40.00 | $0.40 |

- **Image generation:**
  - Models: `gpt-image-2.6-sunburst` and `gpt-image-2.6-flare`. Image output costs $30 per 1M tokens and text input $5 per 1M ([pricing](https://developers.openai.com/api/docs/pricing)).
  - OpenAI now publishes only a token calculator, not a fixed per-image price. Read the `usage` field from each response to get the real cost. The quality options are `low|medium|high|xhigh|max`. GPT Image models older than `gpt-image-2` have shut down.
  - The image guide's examples still use `gpt-image-2.5-*`.

  ([image guide §Cost](https://developers.openai.com/api/docs/guides/image-generation#cost-and-latency))
- **Usage fields:** `response.usage.{input_tokens, input_tokens_details.cached_tokens, output_tokens, output_tokens_details.reasoning_tokens, total_tokens}`.
- **Test connection:** `GET /v1/models`.
- **Errors:** `RateLimitError`, `APIConnectionTimeoutError`, … `maxRetries` (SDK typings).

---

### A4. Ollama (local)

- **API:** default base URL `http://localhost:11434/api` ([API intro](https://docs.ollama.com/api/introduction)).
  - Structured output: `POST /api/chat` with `"stream": false, "format": <JSON Schema>`. `"json"` gives free-form JSON. The docs show `z.toJSONSchema()` for JavaScript, and Ollama recommends also putting the schema in the prompt as a string. **Ollama's cloud does not support structured outputs** ([structured outputs](https://docs.ollama.com/capabilities/structured-outputs)).
  - Usage fields: `prompt_eval_count` (input tokens), `eval_count` (output tokens), `total_duration` ([/api/chat](https://docs.ollama.com/api/chat)).
  - Test connection: `GET /api/tags` lists local models ([/api/tags](https://docs.ollama.com/api/tags)).
- **npm `ollama`:** 0.6.4 (2026-09). One dependency (`whatwg-fetch`), about 190 KB. Provides `chat`, `list` and `show` ([npm](https://www.npmjs.com/package/ollama)).
- **arm64:** the official Linux ARM64 build is `ollama-linux-arm64.tar.zst` ([Linux install](https://docs.ollama.com/linux)). The Docker image is in [docs](https://docs.ollama.com/docker).
- Configure the base URL per install (for example `http://ollama:11434` in Docker Compose). Never expose it publicly, because Ollama has no auth.
- No image generation. Cost is $0, but still track tokens.

---

### A5. Recommendations

**SDK vs plain `fetch`**
| Provider | Recommendation | Why |
|---|---|---|
| Gemini | **SDK (`@google/genai`)** behind the adapter. A raw REST `generateContent` call is a fallback | The API surface is moving (Interactions vs generateContent), and the SDK tracks it. It is pure JS, so it works on arm64. Dependencies are moderate (google-auth-library, ws) |
| Anthropic | **SDK** | `messages.parse` + `zodOutputFormat` validate for you. Typed errors and retries are built in. Pure JS |
| OpenAI | **SDK** | `responses.parse` + `zodTextFormat` |
| Ollama | **plain `fetch`** (or the tiny `ollama` package) | Two endpoints. Node's native `fetch` is enough |

- All four are pure JS with no native addons, so arm64 is not a concern. Install size (14–37 MB each) is the main cost.
- To keep the image small, lazy-`import()` each SDK only when that provider is configured.

**Common interface**

Request:

```ts
interface AIProvider {
  id: 'gemini'|'anthropic'|'openai'|'ollama';
  capabilities: { structured: true; imageGeneration: boolean };
  testConnection(): Promise<{ ok: boolean; models?: string[]; error?: string }>;   // models.list / GET /api/tags
  generateStructured<T>(schema: z.ZodType<T>, prompt: { system: string; user: string },
                        opts?: { model?: string; temperature?: number; maxOutputTokens?: number;
                                 timeoutMs?: number; signal?: AbortSignal })
    : Promise<{ data: T; usage: { inputTokens: number; outputTokens: number; thoughtTokens?: number; cachedTokens?: number };
                model: string /* as returned by API */; provider: string; costUsd: number | null; raw?: unknown }>;
  generateImage?(prompt: string, opts?: { size?: '512'|'1K'; signal?: AbortSignal })
    : Promise<{ bytes: Buffer; mime: string; usage; model; provider; costUsd: number | null }>;
}
```

Implementation:
- Convert the schema once with `z.toJSONSchema(schema)`.
- Apply each provider's quirks:
  - Anthropic: `additionalProperties:false`, no min/max.
  - OpenAI: all fields `required`; make optional fields nullable.
  - Gemini: unsupported keywords are stripped.
- Keep schemas flat. Express optional fields as `nullable`.
- Always run `schema.parse()` on the result, whatever the provider guarantees.

**Retry, backoff and timeouts**
- Retry only on 408, 409, 429, 5xx, 529 (Anthropic overloaded) and network errors. Use at most 3 attempts with exponential backoff and full jitter (base 1 s, cap 20 s), and honour `retry-after` headers.
- Do **not** retry 400 errors (schema rejected) or 401/403. Show those to the user.
- Turn off SDK-internal retries (`maxRetries: 0`) so retries are not stacked twice, or rely on the SDK's retries instead of your own.
- Timeouts: about 60 s for text and about 120 s for images, enforced with `AbortSignal.timeout()`.
- Limit concurrency per provider (for example p-limit at 2–4) for bulk enrichment, so the free-tier RPM is not exceeded.

**Cost estimation**
- Keep a price table per model that the user can override. Ship defaults in a file such as `prices.json`, with an "as of" date, and let an admin override them in settings.
- Fields per model:
  - `inputPerMTok`, `outputPerMTok`, `cachedInputPerMTok`
  - optional `tiers` (Haiku 5.5 has prices above 100k tokens; Gemini 3.8 Flash changes price on a date)
  - `imagePerUnit` or `imageOutputPerMTok`
- Compute cost from the usage the API **returns** and count thinking tokens as output. Show "unknown" for models not in the table rather than $0.
- Store `{provider, model, inputTokens, outputTokens, costUsd, feature, ts}` in an `ai_usage` table.

**Prompt-injection hygiene** ([OWASP LLM01](https://genai.owasp.org/llmrisk/llm01-prompt-injection/))
- Put user-provided words or sentences only in the user turn. Wrap them in clear delimiters (for example `<word>…</word>`), escape or strip the delimiter if it appears inside, and cap the length.
- Tell the model in the system prompt to treat delimited content as data.
- Rely on structured output plus Zod validation. Enum-check fields like `gender ∈ {der,die,das}` and `pos`. Strip HTML from model output before rendering, or render it as text.
- Never give the model tools or URLs. Never interpolate model output into SQL or HTML without escaping.
- Imported CSV and Anki content is untrusted in the same way.

---

### A6. Offline German lemmatisation and POS in Node (brief)

- **Best fit: Wiktionary via wiktextract / kaikki.org.**
  - The German dictionary covers about 353k word forms, with POS on each sense. Inflected-form entries carry `form_of: [{word: <lemma>}]`.
  - Build a local `form → [lemma, pos, tags]` SQLite table at build time, then look up offline.
  - The post-processed per-language JSONL (1.0 GB) is marked **DEPRECATED**, so use the raw data dump ([kaikki German](https://kaikki.org/dictionary/German/index.html), [raw data](https://kaikki.org/dictionary/rawdata.html), [wiktextract `form_of`](https://github.com/tatuylonen/wiktextract)).
  - License: Wiktionary is CC BY-SA, so attribution is required.
- **Hunspell German** (`dictionary-de` 3.0.0 plus `nodehun`/`hunspell-asm`) can stem words, but the packages have been unmaintained since 2022–23 ([npm dictionary-de](https://www.npmjs.com/package/dictionary-de), [npm nodehun](https://www.npmjs.com/package/nodehun)).
- `wink-nlp` ships only English models ([npm wink-eng-lite-web-model](https://www.npmjs.com/package/wink-eng-lite-web-model)). spaCy is Python.
- Practical approach:
  1. Normalise the word (case, ß/ss, separable-verb particles).
  2. Look up the Wiktionary form→lemma table.
  3. If that fails, ask the LLM for structured output `{lemma, pos, gender, plural}`, then check that lemma against the dictionary.

---

### B7. Anki `.apkg` / `.colpkg` format (verified in `ankitects/anki` source)

**Package versions** ([meta.rs](https://github.com/ankitects/anki/blob/main/rslib/src/import_export/package/meta.rs), [import_export.proto](https://github.com/ankitects/anki/blob/main/proto/anki/import_export.proto))
| `meta` version | Collection file | DB schema | Compression | Media map |
|---|---|---|---|---|
| (no `meta`) Legacy1 | `collection.anki2` | V11 | zip deflate | JSON `{"0":"img.jpg"}` in the `media` file |
| (no `meta`, or `meta`=2) Legacy2 | `collection.anki21` | V11 | zip deflate | JSON |
| `meta`=3 Latest | **`collection.anki21b`** | **V18** | **zstd** (zip entry stored) | **protobuf `MediaEntries{name,size,sha1}`, zstd-compressed** |

- `meta` is a protobuf `PackageMetadata{version}` stored at the zip root.
- **Every** export writes `meta`, then the real collection, then a **dummy `collection.anki2`**. The dummy contains one note saying "please update Anki". Readers that only look for `collection.anki2` therefore show that dummy note ([colpkg/export.rs](https://github.com/ankitects/anki/blob/main/rslib/src/import_export/package/colpkg/export.rs)).
- Media files are zip entries named `0`, `1`, … In the Latest format **each media file is individually zstd-compressed** (`MediaCopier::new(meta.zstd_compressed())`).
- How to detect the format: read `meta` and use its version. If `meta` is missing, `collection.anki21` present means Legacy2, otherwise Legacy1. A meta version of Unknown means "too new".

**"Support older Anki versions" option** ([manual](https://docs.ankiweb.net/exporting.html), [apkg/export.rs](https://github.com/ankitects/anki/blob/main/rslib/src/import_export/package/apkg/export.rs))
- Checked: Legacy2 (`collection.anki21`, schema 11, JSON media map, no zstd).
- Unchecked (the default in modern Anki): Latest (`anki21b`, schema 18, zstd collection and media, protobuf media map). The manual says "media files will be compressed … not readable by older Anki clients".
- History: the new colpkg format arrived in **2.1.50** ([release](https://github.com/ankitects/anki/releases/tag/2.1.50)). The new import/export code became the default for apkg in **2.1.55** ([release](https://github.com/ankitects/anki/releases/tag/2.1.55)).

**Schema** ([schema11.sql](https://github.com/ankitects/anki/blob/main/rslib/src/storage/schema11.sql), [schema15_upgrade.sql](https://github.com/ankitects/anki/blob/main/rslib/src/storage/upgrades/schema15_upgrade.sql), [schema18_upgrade.sql](https://github.com/ankitects/anki/blob/main/rslib/src/storage/upgrades/schema18_upgrade.sql), [AnkiDroid DB wiki](https://github.com/ankidroid/Anki-Android/wiki/Database-Structure))
- Both formats have these tables:
  - `notes(id, guid, mid, mod, usn, tags, flds /*fields joined by \x1f*/, sfld, csum, flags, data)`
  - `cards(id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data)`
  - `revlog(...)`
- **Legacy V11:** note types, decks and deck configs are JSON blobs in `col.models`, `col.decks` and `col.dconf`. Each model has `flds[].name`, `tmpls[].qfmt/afmt` and `css`.
- **V18:** separate tables:
  - `notetypes(id, name, mtime_secs, usn, config BLOB)`
  - `fields(ntid, ord, name, config BLOB)`
  - `templates(ntid, ord, name, mtime_secs, usn, config BLOB)`
  - `decks(id, name, …, common BLOB, kind BLOB)`
  - plus `deck_config`, `config` and `tags`

  The `config` columns are **protobuf**, so template HTML lives inside the protobuf. Deck names use `\x1f` as the hierarchy separator.
- **Red flag: the `name` columns use `COLLATE unicase`.** This is a custom collation that Anki registers itself. Neither `node:sqlite` nor `better-sqlite3` exposes custom collations (no collation API in their docs or `lib/`). Any query that sorts or compares on those columns (`ORDER BY name`, `WHERE name = ?`) fails with "no such collation sequence". Select by id or ntid only and sort in JS. Open the database read-only.

---

### B8. Node libraries

**SQLite**
| Option | Status |
|---|---|
| `node:sqlite` | Stability **1.2 Release candidate** in Node 24 and 26 docs; **1.1 Active development** in Node 22. Unflagged since 22.13 and 23.4 ([Node 24 sqlite docs](https://nodejs.org/docs/latest-v24.x/api/sqlite.html), [Node 22](https://nodejs.org/docs/latest-v22.x/api/sqlite.html)) |
| `better-sqlite3` **13.2.0** | Node ≥ 22. Ships **Node-API prebuilds inside the npm tarball** for `linux-arm64`, `linuxmusl-arm64` (Alpine), linux-x64, darwin and win32, so no compiler is needed on arm64 (verified with `npm pack`) ([npm](https://www.npmjs.com/package/better-sqlite3)) |

- Node LTS schedule: v24 "Krypton" is in maintenance LTS until 2028-04. **v26 "Lithium" became Active LTS on 2026-10-28** ([schedule.json](https://github.com/nodejs/Release/blob/main/schedule.json)).
- Recommendation: use the same driver as the app's main database. For a short-lived, read-only import DB, `node:sqlite` is sufficient and adds no dependency.

**zstd**
- `node:zlib` `zstdDecompressSync` / `createZstdDecompress` were added in **v23.8.0 and v22.15.0**. They are still **Stability 1 – Experimental** in Node 26 ([zlib docs](https://nodejs.org/api/zlib.html#zlibzstddecompresssyncbuffer-options)). They support `maxOutputLength`, which is a useful bomb guard.
- Pure-JS fallback: `fzstd` 0.1.1 (about 8 kB, no update since 2024-03).
- Native: `@mongodb-js/zstd` 7.0.1 (prebuild-install for Node-API).
- **Recommendation:** use built-in `zlib` zstd (Node ≥ 22.15), with `fzstd` as a fallback.

**Zip**
- `yauzl` **3.4.0**: streams entries with `lazyEntries: true`. `validateEntrySizes` is on by default (it checks that the declared uncompressed size matches the actual size), and the README has a section on zip-bomb defence ([npm](https://www.npmjs.com/package/yauzl)). **Recommended.**
- `fflate` 0.8.4: supports a streaming `Unzip` and a `filter`.
- `unzipper` 0.12.5 works, but it parses streams from local headers, which is weaker against crafted archives.
- **Node 26.8+ adds an experimental `zlib.ZipFile`/`ZipBuffer`** (Stability 1.0 – early development) ([zlib docs](https://nodejs.org/api/zlib.html#class-zlibzipfile)). It is too new to rely on.

**Zip-bomb and path-safety limits to enforce**
- Upload size (for example 200 MB).
- Entry count (for example ≤ 20,000).
- Per-entry declared and actual uncompressed size: count bytes while streaming and abort when a limit is passed.
- Total uncompressed size (for example ≤ 2 GB).
- Compression ratio (for example abort above 100:1 on large entries).
- After zip extraction, a **second limit on the zstd output** (`maxOutputLength`).
- Ignore entry paths and use only the names `meta`, `collection.*`, `media` and numeric names. Sanitise media file names from the map: no `/`, `\`, `..` or NUL, NFC-normalised. Anki itself does this (`safe_normalized_file_name` in [media.rs](https://github.com/ankitects/anki/blob/main/rslib/src/import_export/package/media.rs)).
- Allowlist media extensions and MIME types.

**Existing JS apkg parsers**
- `anki-apkg-parser` **2.0.1** (2026-10-27, MIT, one maintainer). Supports anki2, anki21 and **anki21b**. Dependencies: `yauzl`, `fzstd`, `protobufjs`. Uses `node:sqlite` and needs Node ≥ 22.13. Deck and notetype config from V18 is returned as raw protobuf `Buffer`s ([npm](https://www.npmjs.com/package/anki-apkg-parser), [repo](https://github.com/74Genesis/anki-apkg-parser)). Usable as a reference or dependency, but it is a single-maintainer project, so review it and pin the version.
- `anki-reader` 0.3.0 has had no release since 2023-11. **Stale** ([npm](https://www.npmjs.com/package/anki-reader)).

---

### B9. Importing revlog into FSRS

**Revlog columns** ([AnkiDroid wiki](https://github.com/ankidroid/Anki-Android/wiki/Database-Structure), [schema11.sql](https://github.com/ankitects/anki/blob/main/rslib/src/storage/schema11.sql))
| Column | Meaning |
|---|---|
| `id` | review timestamp in epoch ms |
| `cid` | card id |
| `ease` | 1 Again … 4 Easy. 0 means a manual reschedule. The very old v1 scheduler used 1–3 for learning cards |
| `ivl` / `lastIvl` | negative values are seconds, positive values are days |
| `factor` | ease in permille, **or FSRS difficulty scaled to 100–1100 when FSRS is enabled** |
| `time` | answer time in ms, capped at 60 s |
| `type` | 0 learn, 1 review, 2 relearn, 3 filtered, 4 manual, 5 rescheduled |

**ts-fsrs 6.0.1** (2026-11-22; **requires Node ≥ 24**) ([npm](https://www.npmjs.com/package/ts-fsrs), [migration guide](https://open-spaced-repetition.github.io/ts-fsrs/guide/migration))
- **Yes, it can rebuild state from imported history.** `import { Reschedule } from 'ts-fsrs/reschedule'`:
  - `new Reschedule(scheduler).replay({ history: [{ rating, reviewTime }] })` returns a `memoryState` (stability, difficulty, and for FSRS-7 also stabilityFast) without changing the due date.
  - `.reschedule({ history, initialCard })` replays the full scheduling policy and returns `{ card, results }`.
  - `replay()` sorts the history and drops `Rating.Manual`. It throws on an empty or manual-only history. The caller must supply the history **since the latest reset/forget** ([API: reschedule](https://open-spaced-repetition.github.io/ts-fsrs/api/ts-fsrs/reschedule.md)).
- Mapping from revlog: `ease 1–4 → Rating.Again..Easy`, `id → reviewTime`. Map `type 4/5` or `ease 0` to Manual or skip them. _Unverified assumption:_ a `type=4` row with `ivl=0` probably marks a forget/reset boundary. Check this against Anki source before relying on it.
- **Parameter training:**
  - `@open-spaced-repetition/binding` 0.6.3 (Rust via napi-rs, with WASI builds), **beta**. Call `convertCsvToFsrsItems` on a CSV with columns `card_id, review_time, review_rating, review_duration, review_state`, then `computeParameters`.
  - FSRS-7 has 34 weights and FSRS-6 has 21. Use the same `modelVersion` everywhere.

  ([optimizer guide](https://open-spaced-repetition.github.io/ts-fsrs/guide/optimizer/), [train-evaluate](https://open-spaced-repetition.github.io/ts-fsrs/guide/optimizer/train-evaluate))

---

### B10. CSV parsing

| Package | Version | Notes |
|---|---|---|
| `csv-parse` | **7.0.3** (2026-09) | Uses the Node `stream.Transform` API and ships its own TS types. Useful options: `columns`, `bom`, `relax_column_count`, `to_line`/`from_line`, `skip_records_with_error`, and `info` (line and record counters for error reporting) ([npm](https://www.npmjs.com/package/csv-parse), [options](https://csv.js.org/parse/options/to_line/)) |
| `papaparse` | **5.7.1** (2026-11) | Works in browser and Node. Node supports `Papa.NODE_STREAM_INPUT` piping, but `step`/`complete`/`worker` are unavailable in that mode. Types come from `@types/papaparse` 5.5.3 ([npm](https://www.npmjs.com/package/papaparse)) |

**Recommendation:** use **`csv-parse`** on the server and stream with `for await (const rec of fs.createReadStream(f).pipe(parse({ bom: true, columns: true, relax_column_count: true, info: true })))`.
- Detect the delimiter by sniffing (`, ; \t`). Anki text exports may begin with `#key:value` header lines (for example `#separator:tab`). This is unverified, so handle it defensively.
- For a **dry run**, parse the whole stream (or the first N lines with `to_line`). Validate each row with Zod and collect `{line, errors}`. Compute the diff (new, duplicate by normalised lemma, conflict) without writing anything. Then commit inside one transaction keyed by a dry-run token or hash of the file.
- PapaParse is only worth using if the same parser should run in the browser for a client-side preview.

---

### Red flags summary

1. **Model churn and silent routing.**
   - Gemini routes deprecated IDs to other models at different prices (`gemini-2.5-flash` → `gemini-3.5-flash-lite`). `gemini-2.5-flash-image` shuts down on 2027-03-15.
   - **Gemini 3.8 Flash prices double on 2027-01-01.**
   - Keep model IDs and prices in config, and log the model the API actually returns.
2. **The Gemini free tier trains on your data**, and image generation has no free tier. Anthropic has no free tier at all.
3. **Node version floor.**
   - ts-fsrs 6 requires **Node ≥ 24**.
   - `@google/genai` and `openai` require ≥ 22.
   - Built-in zstd needs ≥ 22.15 and is still experimental.
   - Target Node 24 LTS (or 26 LTS).
4. **Anki `anki21b` quirks:**
   - zstd-compressed DB and media.
   - protobuf media map and config blobs.
   - a dummy `collection.anki2` in every package.
   - `COLLATE unicase` columns that break `ORDER BY name` in Node SQLite drivers.
5. Each provider enforces a different JSON Schema subset. Keep schemas flat, make optional fields nullable, and always re-validate with Zod.
6. Zip and zstd bomb protection needs limits at **both** layers: zip entries and zstd output.


---

## Deployment, hosting and CI

All facts below were checked against official docs, registries or pricing pages on **2026-12-13**. Each claim links to its source. Snippets are illustrative config only, not application code.

### 0. Version pins at a glance (verified 2026-12-13)

| Component | Current | Recommendation | Source |
|---|---|---|---|
| Caddy | v2.11.9 (released 2026-11-05) | `caddy:2.11` (or `caddy:2-alpine`) | [GitHub releases](https://github.com/caddyserver/caddy/releases), [Docker Hub](https://hub.docker.com/_/caddy) |
| Node.js | 26.x "Lithium" is **Active LTS** since 2026-10-28 (EOL 2029-04-30); 24.x "Krypton" is in Maintenance until 2028-04-30 | `node:26-slim` | [Node release schedule](https://raw.githubusercontent.com/nodejs/Release/main/schedule.json), [dist index](https://nodejs.org/dist/index.json) |
| PostgreSQL | 19.0 (released 2026-11-19), 18.7, 17.12 | `postgres:18` now; move to 19 after a few minor releases | [PostgreSQL versioning](https://www.postgresql.org/support/versioning/) |
| Docker Compose | v5.8.1 (`docker compose` CLI plugin) | latest from Docker apt repo | [docker/compose releases](https://github.com/docker/compose/releases) |
| pnpm | 12.29.0 (12 = current line; 13.0.0-alpha out) | pnpm 12, pinned via `packageManager` | [pnpm releases](https://github.com/pnpm/pnpm/releases), [pnpm install docs](https://pnpm.io/installation) |
| Raspberry Pi OS | Trixie (Debian 13), kernel 6.18, images dated 2026-12-11/12; Bookworm is now "Legacy" | Raspberry Pi OS **Lite 64-bit (Trixie)** | [RPi OS downloads](https://www.raspberrypi.com/software/operating-systems/) |
| cloudflared | 2026.12.0 (amd64, arm64) | `cloudflare/cloudflared` | [Docker Hub tags](https://hub.docker.com/r/cloudflare/cloudflared/tags) |
| Tailscale | v1.106.5 (386, amd64, arm, arm64) | `tailscale/tailscale` or host package | [Docker Hub tags](https://hub.docker.com/r/tailscale/tailscale/tags) |

---

### 1. Docker Compose layout

#### 1.1 Services

| Service | Image | Notes |
|---|---|---|
| `proxy` | `caddy:2.11` | Terminates TLS, serves the static React build, proxies `/api/*` to `api`. Persist `/data` (certificates) and `/config`. [Caddy image docs](https://hub.docker.com/_/caddy) |
| `api` | own image built `FROM node:26-slim` | Not published to the host; reachable only on the Compose network. |
| `web` | build stage only | The React build is copied into the Caddy image (multi-stage), or put on a shared volume. A separate `web` container isn't needed. |
| `db` | `postgres:18` | Healthcheck runs `pg_isready`; `api` waits with `depends_on: condition: service_healthy` ([Compose startup order](https://docs.docker.com/compose/how-tos/startup-order/)). |
| `backup` | `prodrigestivill/postgres-backup-local:18` | See §6. |
| `tunnel` (optional) | `tailscale/tailscale` or `cloudflare/cloudflared` | See §3. |

**Compose spec:** use `docker compose` (v2+ CLI plugin; currently v5.8.1). The top-level `version:` key is **obsolete**. Compose only uses it for information and prints a warning, and always validates against the latest schema ([Compose file reference: version and name](https://docs.docker.com/reference/compose-file/version-and-name/)). Name the file `compose.yaml`.

**Red flag (Postgres 18+ volume path):** starting with PG 18 the official image sets `PGDATA=/var/lib/postgresql/18/docker` and declares the `VOLUME` at **`/var/lib/postgresql`**, not `/var/lib/postgresql/data`. Mount the named volume at `/var/lib/postgresql`. Many older tutorials get this wrong ([postgres image docs](https://github.com/docker-library/docs/blob/master/postgres/content.md)).

#### 1.2 Caddy: arm64 support and versions
- The official `caddy` image is published for `amd64, arm32v6, arm32v7, arm64v8, ppc64le, riscv64, s390x` and Windows. Tags include `2.11.9`, `2.11`, `2`, `2-alpine` and `builder` ([Docker Hub](https://hub.docker.com/_/caddy)). Registry manifests confirm `linux/arm64` on `caddy:2` and `caddy:2-alpine` ([Docker Hub API](https://hub.docker.com/v2/repositories/library/caddy/tags)).
- The image docs publish `443:443/udp` (HTTP/3) and add `--cap-add=NET_ADMIN` ([Docker Hub](https://hub.docker.com/_/caddy)).

#### 1.3 Automatic HTTPS requirements
From the [Caddy Automatic HTTPS docs](https://caddyserver.com/docs/automatic-https):
- **HTTP-01/TLS-ALPN challenges:** the domain's A/AAAA records point to your server, ports **80 and 443 are open externally** (or forwarded to Caddy), and Caddy can bind those ports. Its data directory must also be writable and persistent.
- **DNS-01 challenge:** "does not require any open ports, and the server requesting a certificate does not need to be externally accessible", but Caddy needs API credentials for your DNS provider. DNS providers are **plugins**, so you need a custom build. The `caddy:<ver>-builder` image (xcaddy) exists for this ([Docker Hub](https://hub.docker.com/_/caddy)).
- Hostnames that can't get public certificates (localhost, internal names) are served using Caddy's **own local CA**. iOS won't trust that unless you install the root on the device, so it's not suitable for friends ([Caddy Automatic HTTPS](https://caddyserver.com/docs/automatic-https)).
- **Tailscale:** Caddy can get certificates for `*.ts.net` names from the local tailscaled, and renews them automatically. `tailscale cert` files, by contrast, must be renewed by you ([Tailscale: Enabling HTTPS](https://tailscale.com/kb/1153/enabling-https), [Caddy certificates on Tailscale](https://tailscale.com/docs/integrations/web-servers/caddy/caddy-certificates)).

#### 1.4 SPA fallback and API proxying
The official [Caddyfile common patterns](https://caddyserver.com/docs/caddyfile/patterns) (section "Single-page apps") recommend `handle` blocks so the API is never shadowed by the SPA fallback:

```caddyfile
app.example.com {
	encode
	handle /api/* {
		reverse_proxy api:3000
	}
	handle {
		root * /srv
		try_files {path} /index.html
		file_server
	}
	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		X-Content-Type-Options "nosniff"
		Referrer-Policy "strict-origin-when-cross-origin"
		X-Frame-Options "DENY"
		Permissions-Policy "camera=(), microphone=(), geolocation=()"
		Content-Security-Policy "default-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'"
		-Server
	}
}
```
- `header` syntax: set, `-` deletes a field, `>` defers ([header directive](https://caddyserver.com/docs/caddyfile/directives/header)); `try_files` ([try_files directive](https://caddyserver.com/docs/caddyfile/directives/try_files)).
- PWA specifics: serve `sw.js` and `index.html` with `Cache-Control: no-cache` so updates propagate, and fingerprinted assets with long-lived `immutable` caching. This is standard practice, so tune the header matchers for it.

---

### 2. Raspberry Pi

#### 2.1 Pi 4 vs Pi 5

| | Pi 4 Model B | Pi 5 |
|---|---|---|
| CPU | Quad Cortex-A72 | Quad Cortex-A76 @ 2.4 GHz, "2–3× faster" |
| RAM options | 1–8 GB | up to 16 GB LPDDR4X |
| Fast storage | 2× USB 3.0 (USB-SSD boot) | USB 3 plus **PCIe 2.0**. NVMe through M.2 HAT+ (up to ~500 MB/s; in production until at least Jan 2032) |
| Sources | [Pi 4 product page](https://www.raspberrypi.com/products/raspberry-pi-4-model-b/) | [Pi 5 product page](https://www.raspberrypi.com/products/raspberry-pi-5/), [M.2 HAT+](https://www.raspberrypi.com/products/m2-hat-plus/) |

**Verdict:** either works for a few users. Node, Postgres and Caddy together fit comfortably in 4 GB. A **Pi 4 with 4–8 GB and a USB 3 SSD** is fine if you already own one. If you're buying, get a **Pi 5 (8 GB) with M.2 HAT+ and an NVMe SSD**.

#### 2.2 OS
- Use **Raspberry Pi OS Lite (64-bit)**. The current release is a port of **Debian 13 "Trixie"**, kernel 6.18 (images dated 2026-12-11). Bookworm (Debian 12) is now listed as "Raspberry Pi OS (Legacy)" ([RPi OS downloads](https://www.raspberrypi.com/software/operating-systems/)). "Bookworm or newer" therefore means **Trixie** today.
- **Avoid 32-bit:** Docker says "Docker Engine v28 will be the last major version to support Raspberry Pi OS 32-bit (armhf)" ([Docker: Raspberry Pi OS 32-bit](https://docs.docker.com/engine/install/raspberry-pi-os/)).

#### 2.3 Storage: SSD over SD card
- Postgres does constant small fsync'd writes (WAL, checkpoints). SD cards are the weakest point for durability and wear, so put the OS and the Docker data root (or at least the Postgres volume) on an SSD.
- Pi 5 boots from NVMe automatically when no SD card is inserted. Otherwise set **Advanced Options → Boot Order → NVMe/USB boot** in `raspi-config`. Raspberry Pi Imager can write directly to the NVMe drive ([M.2 HAT+ docs: Boot from NVMe](https://www.raspberrypi.com/documentation/accessories/m2-hat-plus.html#boot-from-nvme)). USB mass-storage boot is documented for Pi 4/5 ([RPi hardware docs: USB mass storage boot / NVMe SSD boot](https://www.raspberrypi.com/documentation/computers/raspberry-pi.html#nvme-ssd-boot)).
- Use a proper 5 V/5 A PSU on the Pi 5 when powering NVMe or USB SSDs, and keep off-device backups regardless (§6).

#### 2.4 Docker on the Pi
- 64-bit Raspberry Pi OS is Debian, so follow **Install Docker Engine on Debian** with the apt repository. Docker supports Debian **Trixie 13 (stable)** and **Bookworm 12 (oldstable)** on **arm64**, with packages currently at 29.x ([Docker: Debian install](https://docs.docker.com/engine/install/debian/)). This installs the `docker compose` plugin.
- Image availability for `linux/arm64` (checked through the Docker Hub registry API):

| Image | arm64? |
|---|---|
| `node:26`, `node:26-slim`, `node:26-alpine`, `node:lts-slim`, `node:24-alpine` | yes ([tags](https://hub.docker.com/_/node/tags)) |
| `postgres:18`, `postgres:18-alpine`, `postgres:17`, `postgres:latest` | yes ([tags](https://hub.docker.com/_/postgres/tags)) |
| `caddy:2`, `caddy:2-alpine` | yes ([tags](https://hub.docker.com/_/caddy/tags)) |
| `prodrigestivill/postgres-backup-local:18` / `:19` | yes (amd64, arm, arm64, ppc64le, s390x) ([tags](https://hub.docker.com/r/prodrigestivill/postgres-backup-local/tags)) |
| `cloudflare/cloudflared`, `tailscale/tailscale` | yes (see §0) |

---

### 3. Secure remote HTTPS access (iPad and friends outside the home)

**Hard requirement:** service workers (and therefore offline PWA behaviour) only run in **secure contexts**. That means HTTPS with a trusted certificate, with `http://localhost` as the only exception ([MDN: Service Worker API](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API)). On the iPad, a self-signed or local-CA certificate won't work unless the root is installed and trusted on each device. Every option below must end in a publicly trusted certificate.

#### 3.1 Comparison

| | **Tailscale (tailnet + HTTPS certs)** | **Tailscale Funnel** | **Cloudflare Tunnel (+ Access)** | **Port-forward + DDNS + Caddy** |
|---|---|---|---|---|
| Cost | Free Personal plan: **up to 6 users, unlimited user devices**; 50 tagged resources free ([pricing](https://tailscale.com/pricing)) | Free; Funnel available on all plans ([Funnel docs](https://tailscale.com/kb/1223/funnel)) | Tunnel is free. Zero Trust Free covers **up to 50 users** ([Cloudflare changelog 2026-11-25](https://developers.cloudflare.com/changelog/post/2026-11-25-activate-pay-as-you-go-cli-mcp/)). You need your own domain. | Domain (or free DDNS name) |
| Domain needed? | No: `machine.tailXXXX.ts.net` | No: `*.ts.net` only | **Yes**: "you must add a website to Cloudflare" before publishing an app ([create tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/)). Quick Tunnels (`trycloudflare.com`) are "for testing and development" only ([Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)). | Yes |
| TLS cert | Let's Encrypt using DNS-01 on `*.ts.net`. Enable MagicDNS and HTTPS in the admin console, then `tailscale cert` or the Caddy integration. **Machine names get published in Certificate Transparency logs.** ([Enabling HTTPS](https://tailscale.com/kb/1153/enabling-https)) | Created automatically ([Funnel](https://tailscale.com/kb/1223/funnel)) | Cloudflare edge certificate | Caddy auto HTTPS (needs ports 80/443 or DNS-01) |
| Friends need an app? | **Yes**: Tailscale client, either as a tailnet user or through **node sharing** (they accept an invite into their own tailnet; the shared machine is quarantined and accepts inbound only) ([Sharing](https://tailscale.com/kb/1084/sharing)) | **No**: public internet URL | **No**: browser only. Access can add email OTP or IdP login in front. | No |
| Exposure | Not on the public internet | **Public.** Ports 443/8443/10000 only, TLS only, "non-configurable bandwidth limits", **beta** ([Funnel](https://tailscale.com/kb/1223/funnel)) | Public hostname, origin hidden, outbound-only connection ([Tunnel overview](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/)) | Home IP and open ports exposed |
| Terms risk | — | — | CDN terms: serving "video or a disproportionate percentage of pictures, audio files, or other large files" without paid products can get you limited ([Service-specific terms](https://www.cloudflare.com/service-specific-terms-application-services/)). Fine for JSON and HTML; **watch pronunciation audio** if you host many clips. | — |
| arm64 | yes | yes | `cloudflared` arm64 image | yes |
| Fragility | iOS allows one active VPN; friends must keep Tailscale on | Low | Access login redirects inside an installed iOS PWA need testing | CGNAT or ISP blocks on 80/443 make it impossible; DDNS upkeep |

#### 3.2 Recommendation for "owner + a few friends"
1. **Default: Tailscale (private tailnet) with Caddy getting the `*.ts.net` certificate.** Nothing is exposed publicly, it's free for ≤6 users, and it gives a real Let's Encrypt certificate, so iOS PWA install and the service worker work. Friends install the Tailscale iOS app and either join as users of your tailnet (counts toward the 6) or get the Pi **shared** to them. Rename the machine to something non-identifying before issuing the certificate, because of CT logs.
2. **If friends won't install anything: Cloudflare Tunnel + a cheap domain**, with Cloudflare Access (email OTP) in front plus the app's own invite-only auth. Keep large audio off the CDN path, or self-generate TTS on device.
3. **Funnel:** use only for a temporary demo. It's beta, public and bandwidth-capped.
4. **Port-forward + DDNS:** last resort. It's the most exposure and the most maintenance, and many ISPs use CGNAT.

---

### 4. Free / low-cost cloud (December 2026)

#### 4.1 App hosts

| Host | Free offer (verified) | Sleep / cold start | Storage | Egress / limits | Source |
|---|---|---|---|---|---|
| **Render** | Free web services: 750 instance-hours/month | Spins down after **15 min** without inbound traffic; spin-up "takes about one minute". Local filesystem is lost on spin-down. | Ephemeral | Monthly bandwidth cap; some outbound ports blocked | [Render free docs](https://render.com/docs/free) |
| **Fly.io** | Free plan: **$1 credit without a card; $5 usage/month once a card is added**; up to 3 Machines | Machines can auto-stop | Volumes $0.15/GB-mo | Cheapest always-on machine (shared-cpu-1x, 256 MB) is $2.19/mo; Managed Postgres Developer $4/mo | [Fly pricing](https://fly.io/docs/about/pricing/) |
| **Railway** | Free plan: **$5 usage/month, no card**; 1 project, up to 3 services, each ≤1 vCPU / 0.5 GB RAM | Services and DBs sleep after **5–10 min without outbound traffic** and wake on request (data kept) | 1 volume, **0.5 GB** | Egress paid from the $5 | [Railway Free plan](https://docs.railway.com/reference/pricing/free-trial), [plans](https://docs.railway.com/reference/pricing/plans) |
| **Koyeb** | **One Free Instance per org**: 0.1 vCPU, 512 MB RAM, 2 GB SSD; **Frankfurt** or Washington only | Scales to zero after **1 hour** without traffic | No volumes on Free | "should not be used for production" | [Koyeb instances](https://www.koyeb.com/docs/reference/instances) |
| **Google Cloud Run** | Monthly free tier (request-based billing): **180,000 vCPU-s, 360,000 GiB-s, 2 M requests** (us-central1 pricing) | Scale-to-zero cold starts with min instances = 0 | None (stateless) | Needs a billing account; no free DB | [Cloud Run pricing](https://cloud.google.com/run/pricing) |
| **Oracle Cloud Always Free (Ampere A1)** | **1,500 OCPU-hours + 9,000 GB-hours/month = 2 OCPUs and 12 GB RAM** for Always Free tenancies (VM.Standard.A1.Flex, arm64); 200 GB block storage total; **10 TB/month outbound** | Always on, but **idle instances may be reclaimed** (over 7 days: p95 CPU < 20%, network < 20%, and for A1 memory < 20%). "Out of host capacity" errors are common. | 200 GB | 10 TB egress | [OCI Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) |

**Red flag:** the Oracle A1 allowance is now **2 OCPU / 12 GB**. Older guides cite 4 OCPU / 24 GB, which is outdated (same source).

#### 4.2 Managed Postgres

| Provider | Free tier (verified) | Sleep / expiry | Backups | Source |
|---|---|---|---|---|
| **Neon** | 100 projects; **100 CU-hours/project/month**; **1 GB storage/project** (20 GB total); **5 GB egress/project**; up to 2 CU | Scales to zero after **5 min** (fixed on Free); resumes "within a few hundred milliseconds". No expiry. | Instant restore / history window **6 h** (≤1 GB changes) | [Neon pricing](https://neon.com/pricing), [plans](https://neon.com/docs/introduction/plans), [scale to zero](https://neon.com/docs/introduction/scale-to-zero) |
| **Supabase** | 2 active projects; **500 MB DB**; shared CPU / 500 MB RAM; 5 GB egress | **Paused after 1 week of inactivity** | **Automatic backups not included** on Free | [Supabase pricing](https://supabase.com/pricing) |
| **Render Postgres** | 1 GB | **Expires 30 days after creation**; 14-day grace, then **deleted** | — | [Render free docs](https://render.com/docs/free) |
| **Aiven** | Free PostgreSQL: **1 CPU, 1 GB RAM, 1 GB storage**, no card, no time limit | May be **powered off** after no initial usage or "no continuative activity" (with notice; you can power it back on) | Automated backups included | [Aiven free PG](https://aiven.io/free-postgresql-database), [Aiven free tier docs](https://aiven.io/docs/platform/concepts/free-plan) |
| **Prisma Postgres** | Free: **200k operations/month, 2 GB storage**, 50 DBs, no card | — | **Backups not available** on Free | [Prisma pricing](https://www.prisma.io/pricing) |

#### 4.3 Recommendation
- **Best "free cloud" equivalent of the Pi: Oracle Always Free A1 VM (arm64, Ubuntu or Oracle Linux) running the same Compose stack** (Caddy + api + postgres + backup). You get 12 GB RAM, 200 GB disk and 10 TB egress at no cost, and the same arm64 images as the Pi. Caveats: you need a card at signup, capacity errors, idle reclamation (a light app could trip the "<20%" rule, so keep backups off-box), and the public IP needs ports 80/443 opened in the OCI security list.
- **Best managed combination:** **Koyeb Free Instance (Frankfurt) for api + static, with Neon Free (pick an EU region)**. Both are always-free with no DB expiry. Expect a cold start after an hour idle (Koyeb) and a few hundred ms on the first DB query (Neon). Avoid **Render Postgres** (30-day expiry), and be careful with **Supabase** (weekly pause, no backups) and **Render web** (about 1 min cold start) for daily-habit use.
- Railway Free is a reasonable alternative: one project, $5/month, with app and DB both sleeping. The 0.5 GB volume is tight but adequate for a vocabulary DB.

---

### 5. Multi-arch builds in GitHub Actions

| Action | Current major (latest tag) | Source |
|---|---|---|
| `docker/setup-qemu-action` | **v4** (v4.4.0) | [releases](https://github.com/docker/setup-qemu-action/releases) |
| `docker/setup-buildx-action` | **v4** (v4.4.1) | [releases](https://github.com/docker/setup-buildx-action/releases) |
| `docker/build-push-action` | **v7** (v7.4.0) | [releases](https://github.com/docker/build-push-action/releases) |
| `docker/login-action` | **v4** (v4.8.0) | [releases](https://github.com/docker/login-action/releases) |
| `docker/metadata-action` | **v6** (v6.2.0) | [releases](https://github.com/docker/metadata-action/releases) |
| `docker/github-builder` reusable workflow | `@v1`: computes the per-platform matrix on native runners and merges the manifest | [Docker docs: multi-platform with GHA](https://docs.docker.com/build/ci/github-actions/multi-platform/) |

- **Native arm64 runners:** `ubuntu-24.04-arm`, `ubuntu-22.04-arm` and `ubuntu-26.04-arm` are standard GitHub-hosted runners for **both public and private repos**. They are **free and unlimited on public repos**. On private repos they draw from the account's included compute ([GitHub-hosted runners reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)).
- **Private-repo billing:** GitHub Free includes **$12 of compute per month**, with 500 MB artifact storage and 10 GB cache per repo. Linux 2-core arm64 costs **$0.005/min** versus $0.006/min for x64 ([Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions), [runner pricing](https://docs.github.com/en/billing/reference/actions-runner-pricing)). That's roughly 2,400 arm64 minutes a month.
- **Strategy:** build each platform on its **native runner** (`ubuntu-24.04` for amd64, `ubuntu-24.04-arm` for arm64) and merge digests, or use `docker/github-builder`. QEMU emulation works, but it's much slower for `pnpm install` and native modules. Use `cache-from/cache-to: type=gha`.
- **GHCR:** log in with `docker/login-action` to `ghcr.io` using `GITHUB_TOKEN` (`permissions: packages: write`). Container registry storage and bandwidth are **currently free**, with at least one month's notice promised before any change. Public packages are free ([GitHub Packages billing](https://docs.github.com/en/billing/concepts/product-billing/github-packages)).
- Base images are multi-arch, as verified in §2.4 (`node:26-slim`/`-alpine`, `postgres:18`, `caddy:2`).

---

### 6. Postgres backups

#### 6.1 `prodrigestivill/postgres-backup-local`
- **Maintained:** yes. The repo isn't archived (about 1.2k stars); the last commit, "Add pg version 19", landed on **2026-12-04**, after PG 18 support in Sept 2025 ([repo](https://github.com/prodrigestivill/docker-postgres-backup-local)). Commits are infrequent but track new PG majors.
- **Arch:** `linux/amd64, arm64, arm/v7, s390x, ppc64le`. Tags `18`, `19`, `*-alpine` and `*-debian` were all updated 2026-12-04 ([README](https://github.com/prodrigestivill/docker-postgres-backup-local), [Docker Hub](https://hub.docker.com/r/prodrigestivill/postgres-backup-local/tags)).
- **Features:** `SCHEDULE` (cron, default `@daily`, honours `TZ`), rotation via `BACKUP_KEEP_DAYS=7 / WEEKS=4 / MONTHS=6`, `BACKUP_KEEP_MINS`, `POSTGRES_EXTRA_OPTS` (default `-Z1`), a `HEALTHCHECK_PORT`, and Docker secrets (`*_FILE`). It writes `last/`, `daily/`, `weekly/` and `monthly/` folders (hard links) with `*-latest.sql.gz` symlinks.
- **Restore (from the README):**
  `docker exec -it <backup-container> sh -c "zcat /backups/daily/<db>-latest.sql.gz | psql -U <user> -d <db> -W"`
  or run a throwaway `postgres:<ver>` container with `zcat ... | psql --host=db ...`.

#### 6.2 Cron + `pg_dump` script
A host cron job runs `docker compose exec -T db pg_dump -Fc ...` to a dated file, followed by `find -mtime +N -delete`. This has no extra image and lets you use custom format (`-Fc`) for selective `pg_restore`. The cost is that you own rotation, failure alerts and health checks.

#### 6.3 Recommendation
- Use **`prodrigestivill/postgres-backup-local:18`** with a pinned tag that matches the server major (`pg_dump` must be at least the server version). Mount `/backups` on the SSD.
- **Add an off-device copy.** A Pi SSD failure or an Oracle reclamation would take local backups with it. Options: rclone or restic from `/backups` to cloud object storage, or to the owner's other machine over Tailscale.
- **Restore drill:** monthly, restore `daily/*-latest.sql.gz` into a scratch `postgres:18` container and run a row-count sanity query. Write the restore steps down once in the repo's ops notes.

---

### 7. GitHub Codespaces

- **Free quota (personal accounts):** GitHub Free gets **120 core-hours/month** of compute and **15 GB-month storage**; GitHub Pro gets 180 h and 20 GB-month. Compute is multiplied by core count, so a 2-core machine gives **60 wall-clock hours**. Without a payment method, usage is blocked at the quota ([Codespaces billing](https://docs.github.com/en/billing/concepts/product-billing/github-codespaces)).
- **Compose-based devcontainer:** `devcontainer.json` supports `dockerComposeFile`, `service`, `workspaceFolder`, `runServices`, `shutdownAction` and `overrideCommand` ([devcontainer spec / schema](https://github.com/devcontainers/spec/blob/main/schemas/devContainer.base.schema.json), [reference](https://containers.dev/implementors/json_reference/)). The typical pattern is an `app` service (the dev container) plus a `db` service (`postgres:18`), with the app reaching `db:5432` over the Compose network.
- **Node feature:** `ghcr.io/devcontainers/features/node` is at feature version **2.1.2**. Options include `version` (default `lts`), `pnpmVersion` (default `latest`), `npmVersion`, `nvmVersion` and `nodeGypDependencies` ([feature definition](https://github.com/devcontainers/features/blob/main/src/node/devcontainer-feature.json)). Set `"version": "26"` explicitly.
- **Ports:** `forwardPorts` / `portsAttributes` in `devcontainer.json`. Forwarded ports are private by default and can be made public. Org-only visibility needs Team or Enterprise ([Forwarding ports in Codespaces](https://docs.github.com/en/codespaces/developing-in-a-codespace/forwarding-ports-in-your-codespace)).
- **Playwright:** in `postCreateCommand`, run `pnpm exec playwright install --with-deps chromium`. That installs the browser plus OS dependencies ([Playwright browsers docs](https://playwright.dev/docs/browsers)). Current Playwright is v1.66.0 ([releases](https://github.com/microsoft/playwright/releases)). Alternatively base the container on `mcr.microsoft.com/playwright:v<ver>-noble` ([Playwright Docker](https://playwright.dev/docs/docker)). Browsers add about 1 GB, which counts against storage quota for custom images.
- **Dependabot** can keep devcontainer Features updated (`package-ecosystem: devcontainers`) ([Dependabot ecosystems](https://docs.github.com/en/code-security/reference/supply-chain-security/supported-ecosystems-and-repositories)).

---

### 8. GitHub Actions CI

| Action | Current major | Source |
|---|---|---|
| `actions/checkout` | **v7** (v7.0.1) | [README](https://github.com/actions/checkout) |
| `actions/setup-node` | **v7** (v7.2.0, 2026-12-02) | [README](https://github.com/actions/setup-node) |
| `pnpm/action-setup` | **v6** (v6.1.1). Supports pnpm ≤12 and pairs with `setup-node` | [README](https://github.com/pnpm/action-setup) |
| `pnpm/setup` | **v3** (v3.1.2). Installs the pnpm native binary **and** the Node runtime, runs install, `cache: true` caches the store. Replaces `setup-node`. | [pnpm CI docs](https://pnpm.io/continuous-integration) |
| `actions/cache` | **v6** (v6.1.0) | [releases](https://github.com/actions/cache/releases) |

- **pnpm caching:** with `actions/setup-node@v7`, auto-caching only applies to npm. For pnpm, set `cache: pnpm` explicitly ([setup-node README](https://github.com/actions/setup-node)). Alternatively use `pnpm/setup` with `cache: true`. pnpm also suggests caching `pnpm cache path` (metadata) and warns "**Do not use Corepack**" in CI ([pnpm CI docs](https://pnpm.io/continuous-integration)).
- **Postgres service container for integration tests:** use `services.postgres.image: postgres:18`, `env: POSTGRES_PASSWORD`, `ports: 5432:5432`, and `options: --health-cmd pg_isready --health-interval 10s --health-timeout 5s --health-retries 5` ([GitHub docs: PostgreSQL service containers](https://docs.github.com/en/actions/tutorials/use-containerized-services/create-postgresql-service-containers)). Service containers need Linux runners.
- **Dependency auditing:** `pnpm audit --audit-level high` exits 1 at or above the level. Fix with `pnpm update`, `overrides` in `pnpm-workspace.yaml`, or `pnpm audit --fix`; accept known issues with `audit.ignore` ([pnpm audit](https://pnpm.io/cli/audit)).
- **Dependabot:** supports `npm` (covers pnpm v7–v12 lockfiles), `docker`, `docker-compose`, `github-actions` and `devcontainers` ecosystems ([Dependabot supported ecosystems](https://docs.github.com/en/code-security/reference/supply-chain-security/supported-ecosystems-and-repositories)). Group minor and patch updates to limit PR noise. Pin third-party actions by SHA.
- **Suggested jobs:** `lint+typecheck` → `unit` → `integration` (Postgres service) → `e2e` (Playwright, Chromium only) → on `main`: multi-arch image build to GHCR (§5). Deploy to the Pi with `docker compose pull && docker compose up -d`, triggered manually or by a Tailscale-connected job (`tailscale/github-action`), or with a pull-based updater.

---

### 9. Package manager: pnpm vs npm workspaces

- **Corepack:** "Corepack is distributed with Node.js from version 14.19.0 up to (but not including) 25.0.0" ([corepack README](https://github.com/nodejs/corepack)). The Node 24 docs state "Corepack will no longer be distributed starting with Node.js v25" ([Node 24 corepack docs](https://nodejs.org/docs/latest-v24.x/api/corepack.html)). There is no Corepack page in the v26 docs (404). **On Node 26 LTS, `corepack enable` is unavailable unless you `npm i -g corepack`.**
- **pnpm 12** is the current line. It's a **native executable that needs no Node.js** once installed, with prebuilt binaries for Linux glibc/musl x64 and arm64 among others. Install it with the standalone script, `npx get-pnpm` (Node ≥22.13), or `npm i -g pnpm@latest` (Node ≥18). It supports Node 18–26. It honours the `packageManager` / `devEngines.packageManager` field and switches to the pinned version ([pnpm installation](https://pnpm.io/installation)).
- **npm workspaces** ship with Node and add zero tooling ([npm workspaces](https://docs.npmjs.com/cli/using-npm/workspaces)). However, they have a flat `node_modules` (phantom dependencies), slower installs, and weaker workspace filtering.

**Recommendation:** use **pnpm 12** with `pnpm-workspace.yaml` (e.g. `apps/api`, `apps/web`, `packages/shared`) and pin `"packageManager": "pnpm@12.x.y"`. Install it with `pnpm/setup@v3` in CI, the devcontainer node feature's `pnpmVersion` in Codespaces, and the standalone script or `npm i -g pnpm@12` in Dockerfiles. **Don't rely on Corepack.** Use `pnpm deploy --filter api --prod` (or `--filter`) to produce a slim API image.

---

### 10. Red flags summary
1. **Corepack is gone from Node ≥25.** Node 26 is the current LTS, so don't build CI or Dockerfiles around `corepack enable`.
2. **The `postgres:18`+ volume path changed** to `/var/lib/postgresql`. Mounting `/var/lib/postgresql/data` the old way risks losing data.
3. **PostgreSQL 19.0 is only 3 weeks old.** Use 18.x for now; managed providers may lag on 19.
4. **The Oracle Always Free A1 allowance is now 2 OCPU / 12 GB** (not 4/24). Idle reclamation and capacity errors apply.
5. **Render free Postgres is deleted** 30 days after creation plus a 14-day grace period. Supabase Free pauses after 7 days idle and has no backups. Prisma Free has no backups.
6. **Tailscale HTTPS certificates publish machine names to public CT logs.** Funnel is beta, public and bandwidth-capped.
7. **Cloudflare CDN terms** can limit sites serving a "disproportionate" share of audio or large files. Relevant if you add pronunciation audio.
8. **iOS PWAs need a publicly trusted HTTPS origin.** Caddy's internal CA and self-signed certificates won't work on friends' devices.
9. **Docker on 32-bit Raspberry Pi OS ends with Engine v28.** Use 64-bit Trixie.
10. **Codespaces Free is 120 core-hours**, which is only 60 h on a 2-core machine. Stop codespaces when you're done and keep the Playwright install to Chromium only.


---


---

_Added 2026-12-24 (correction to B7, from the imports stream):_ with Anki's schema 18, not only sorting fails without the `unicase` collation. In a reproduction of that schema, every query tried on `fields` and `templates` failed because of their `unicase` index. The importer renames the collation in its private copy before reading it. This was not checked against a real Anki export.
