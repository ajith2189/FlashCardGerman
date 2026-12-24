/**
 * Hard limits for untrusted import files. Every byte limit is enforced on what is ACTUALLY read or decompressed,
 * while streaming; sizes declared in zip or zstd headers are never trusted.
 */
export interface ImportLimits {
  /** Zip entries in one package. */
  maxEntries: number;
  /** Decompressed size of the collection database. */
  maxCollectionBytes: number;
  /** Decompressed size of `meta` and of the media map. */
  maxMapBytes: number;
  /** One image. Larger images are skipped, the note is still imported. */
  maxImageBytes: number;
  /** Everything decompressed from one package, both layers (zip and zstd) added up. */
  maxTotalBytes: number;
  /** Output to input ratio above which a stream is a bomb, checked once `ratioFloorBytes` were produced. */
  maxRatio: number;
  ratioFloorBytes: number;
  /** Notes or CSV rows. */
  maxRows: number;
  maxColumns: number;
  /** Text of all fields together, held in memory while staging. */
  maxTextChars: number;
  /** HTML of one field that is looked at. */
  maxFieldChars: number;
  /** Plain text kept per field. */
  maxFieldText: number;
  maxReviews: number;
  maxReviewsPerCard: number;
  maxCsvBytes: number;
  /** The database reader thread is killed after this time. */
  sqliteTimeoutMs: number;
}

const MB = 1024 * 1024;

export const DEFAULT_LIMITS: ImportLimits = {
  maxEntries: 20_000,
  maxCollectionBytes: 256 * MB,
  maxMapBytes: 8 * MB,
  maxImageBytes: 10 * MB,
  maxTotalBytes: 1024 * MB,
  maxRatio: 100,
  ratioFloorBytes: 8 * MB,
  maxRows: 20_000,
  maxColumns: 100,
  maxTextChars: 48 * MB,
  maxFieldChars: 64 * 1024,
  maxFieldText: 2000,
  maxReviews: 300_000,
  maxReviewsPerCard: 2000,
  maxCsvBytes: 10 * MB,
  sqliteTimeoutMs: 60_000,
};
