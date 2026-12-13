# Progress log

## Phase 0 — Plan (2026-12-13)

**Done**

- Five parallel research subagents ran on: data sources and licences, frontend/PWA/iPad, backend/DB/auth/FSRS, AI providers and Anki import, and deployment. Their findings, with sources, are in `docs/RESEARCH.md`.
- Wrote `docs/ARCHITECTURE.md`, `docs/DECISIONS.md` (ADR-001 – ADR-015) and `docs/ROADMAP.md`.
- Confirmed the licences and terms of Wiktionary/kaikki (CC BY-SA 4.0), Wikimedia Commons (per file), Tatoeba (sentences CC BY 2.0 FR; audio licensed per recording, unlicensed recordings skipped) and Unsplash (hotlink only, download tracking, attribution).

**Next:** Phase 1 (Foundation), after the owner approves.

**Open questions for the owner:** see the approval summary (Tatoeba CC BY-NC audio, Gemini free-tier data use, Tailscale for friends, Unsplash as optional).

**Deviations from MASTER_PROMPT**

- Library and API names have changed since the prompt was written. ts-fsrs 6 uses `newCard`/`preview`/`review` instead of `createEmptyCard`/`repeat`/`next`.
- CEFR levels are estimated: no openly licensed German CEFR list exists.
- Unsplash images cannot be offline because its terms require hotlinking.
