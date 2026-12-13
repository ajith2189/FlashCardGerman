/**
 * CONTRACT for the generation pipeline (main agent, integration step) and its inputs:
 * Stream B (dictionary + Tatoeba + AI providers) and Stream C (media).
 * Every field of a draft carries where it came from, so the preview can show it and the user can verify it.
 */
import { z } from 'zod';
import { CATEGORIES, INPUT_TYPES } from '../constants.js';
import { articleSchema, cefrSchema, exampleInputSchema, wordTypeSchema } from './note.js';

export const FIELD_SOURCES = ['dictionary', 'tatoeba', 'ai', 'frequency', 'user'] as const;
export const fieldSourceSchema = z.enum(FIELD_SOURCES);
export type FieldSource = z.infer<typeof fieldSourceSchema>;

export const fieldProvenanceSchema = z.object({
  source: fieldSourceSchema,
  /** 0..1. Dictionary data is high, AI-only data is lower. */
  confidence: z.number().min(0).max(1),
  /** Human-readable, e.g. "Only the AI suggested this gender; please confirm." */
  warnings: z.array(z.string()).default([]),
  /** Citation: dictionary entry id, Tatoeba sentence id, model name... */
  reference: z.string().nullable().default(null),
});
export type FieldProvenance = z.infer<typeof fieldProvenanceSchema>;

export const generateRequestSchema = z.object({
  input: z.string().trim().min(1).max(1000),
  deckId: z.uuid(),
  /** Overrides the detected type (word / phrase / sentence). */
  inputType: z.enum(INPUT_TYPES).optional(),
});
export type GenerateRequest = z.infer<typeof generateRequestSchema>;

export const draftExampleSchema = exampleInputSchema.extend({
  source: z.enum(['tatoeba', 'ai']),
  sourceId: z.string().nullable().default(null),
  author: z.string().nullable().default(null),
  licence: z.string().nullable().default(null),
  /** Only set when a human recording exists for exactly this sentence. */
  audioCandidateId: z.string().nullable().default(null),
});
export type DraftExample = z.infer<typeof draftExampleSchema>;

export const generationDraftSchema = z.object({
  inputType: z.enum(INPUT_TYPES),
  originalInput: z.string(),
  german: z.string(),
  english: z.string(),
  wordType: wordTypeSchema,
  article: articleSchema.nullable(),
  plural: z.string().nullable(),
  infinitive: z.string().nullable(),
  grammar: z.record(z.string(), z.unknown()),
  usageNotes: z.string().nullable(),
  cefrLevel: cefrSchema.nullable(),
  cefrEstimated: z.boolean(),
  category: z.enum(CATEGORIES).nullable(),
  tags: z.array(z.string()),
  examples: z.array(draftExampleSchema),
  /** Per-field provenance, keyed by field name ("article", "plural", "english", "examples.0", ...). */
  fields: z.record(z.string(), fieldProvenanceSchema),
  /** Fields the user MUST confirm before saving (e.g. a noun's gender known only from AI). */
  needsConfirmation: z.array(z.string()),
  /** Existing notes with the same lemma. */
  duplicates: z.array(z.object({ noteId: z.string(), deckName: z.string() })),
});
export type GenerationDraft = z.infer<typeof generationDraftSchema>;

export const generationPreviewSchema = z.object({
  draft: generationDraftSchema,
  /** Which providers contributed, for the "generated with" line. */
  providersUsed: z.array(z.string()),
  /** True when the AI limit was reached or no provider is configured and the draft is dictionary-only. */
  degraded: z.boolean(),
  degradedReason: z.string().nullable(),
});
export type GenerationPreview = z.infer<typeof generationPreviewSchema>;
