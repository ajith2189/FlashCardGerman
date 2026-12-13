/**
 * Owned by Stream A (docs/OWNERSHIP.md). Pure scheduling logic on top of ts-fsrs:
 * no database, no network, no clock except what callers pass in.
 * Stream A: implement and export the scheduler here (see packages/shared/src/schemas/study.ts for the DTOs).
 */
export const STUDY_PACKAGE_READY = true;
