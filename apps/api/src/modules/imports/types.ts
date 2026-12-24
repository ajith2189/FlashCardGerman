/** Internal shapes of the import pipeline: source rows, the staged row and the job state. */
import type { Article, Rating, WordType } from '@gvs/shared';

/** [epoch ms, rating (null = the card was reset to new), answer time in ms] */
export type ReviewEvent = [number, Rating | null, number | null];

export interface SourceCard {
  ord: number;
  suspended: boolean;
  reviews: ReviewEvent[];
}

/** One Anki note or CSV record as plain text; markup never gets this far. */
export interface SourceRow {
  /** Row number shown to the user (CSV: the record number in the file, header included). */
  n: number;
  /** Anki note type id; empty for CSV. */
  type: string;
  text: string[];
  /** Media key of the first usable picture per field. */
  images: (string | null)[];
  /** Whether the field had a recording. Recordings are never imported (see worklog). */
  sounds: boolean[];
  tags: string[];
  cards: SourceCard[];
  /** The source row cannot be used at all. */
  broken?: string;
  /** Something to tell the user about the source row. */
  warning?: string;
}

export interface SourceType {
  id: string;
  name: string;
  fields: string[];
  templates: { ord: number; refs: number[] }[];
  notes: number;
}

export interface SourceImage {
  mime: string;
  ext: string;
}

/** A note ready to be written. Missing grammar stays null. */
export interface DraftNote {
  german: string;
  english: string;
  article: Article | null;
  plural: string | null;
  wordType: WordType;
  tags: string[];
  usageNotes: string | null;
  example: { german: string; english: string; licence: string | null } | null;
  image: string | null;
  licence: string | null;
  hasRecording: boolean;
  /** Per field: why it is missing or needs a look. */
  flags: Record<string, string>;
  lemma: string;
}

export type DuplicateKind = 'existing' | 'file';

/** What `import_staging.row` holds. */
export interface StagedRow {
  src: SourceRow;
  draft: DraftNote | null;
  /** Reason the row cannot be imported. */
  error: string | null;
  warnings: string[];
  duplicate: DuplicateKind | null;
}
