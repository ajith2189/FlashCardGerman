/** CONTRACT for Wave 3 import / export (Phase 8). Imports stage rows first: a failure never touches existing data. */
import { z } from 'zod';

export const IMPORT_TYPES = ['apkg', 'csv'] as const;

export const importJobSchema = z.object({
  id: z.string(),
  type: z.enum(IMPORT_TYPES),
  status: z.enum(['pending', 'running', 'staged', 'committed', 'failed']),
  filename: z.string(),
  rowCount: z.number().int(),
  errorCount: z.number().int(),
  error: z.string().nullable(),
  createdAt: z.string(),
});
export type ImportJob = z.infer<typeof importJobSchema>;

export const importPreviewRowSchema = z.object({
  rowNumber: z.number().int(),
  german: z.string(),
  english: z.string(),
  article: z.string().nullable(),
  /** Why this row will be skipped or needs attention. */
  problems: z.array(z.string()),
});
export const importCommitSchema = z.object({
  deckId: z.uuid(),
  /** Skip rows whose lemma already exists in the user's notes. */
  skipDuplicates: z.boolean().default(true),
});
export type ImportCommit = z.infer<typeof importCommitSchema>;

export const csvMappingSchema = z.object({
  german: z.number().int().min(0),
  english: z.number().int().min(0),
  article: z.number().int().min(0).optional(),
  plural: z.number().int().min(0).optional(),
  tags: z.number().int().min(0).optional(),
  hasHeader: z.boolean().default(true),
});
export type CsvMapping = z.infer<typeof csvMappingSchema>;
