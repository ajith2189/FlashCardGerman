/** CONTRACT for Stream C (audio + images) and the media UI. Licence data is mandatory on every asset. */
import { z } from 'zod';

export const audioCandidateSchema = z.object({
  /** Opaque id the client sends back when attaching. */
  candidateId: z.string(),
  provider: z.string(),
  providerRef: z.string(),
  /** Exactly the text that is spoken. Sentence audio is only offered for that exact sentence. */
  exactText: z.string(),
  language: z.string(),
  mime: z.string(),
  author: z.string().nullable(),
  licence: z.string(),
  licenceUrl: z.string().nullable(),
  attribution: z.string(),
  /** CC BY-NC and similar: shown with a tag and only used because the project is non-commercial. */
  ncLicence: z.boolean(),
  /** Preview URL served through the API (never a direct third-party link for audio). */
  previewUrl: z.string(),
});
export type AudioCandidate = z.infer<typeof audioCandidateSchema>;

export const imageCandidateSchema = z.object({
  candidateId: z.string(),
  provider: z.string(),
  providerRef: z.string(),
  thumbUrl: z.string(),
  /** Unsplash images must be hotlinked, never cached or re-hosted. */
  fullUrl: z.string(),
  hotlinkOnly: z.boolean(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  altText: z.string().nullable(),
  author: z.string(),
  authorUrl: z.string().nullable(),
  sourceUrl: z.string(),
  licence: z.string(),
  attribution: z.string(),
});
export type ImageCandidate = z.infer<typeof imageCandidateSchema>;

export const audioSearchQuerySchema = z.object({
  text: z.string().trim().min(1).max(500),
  kind: z.enum(['word', 'sentence']).default('word'),
});
export const imageSearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(100),
  page: z.coerce.number().int().min(1).max(10).default(1),
});

export const attachMediaSchema = z.object({
  noteId: z.uuid(),
  kind: z.enum(['audio', 'image']),
  candidateId: z.string().min(1),
  /** For example audio: which example of the note. */
  exampleId: z.uuid().optional(),
});
export type AttachMedia = z.infer<typeof attachMediaSchema>;

export const mediaAssetSchema = z.object({
  id: z.string(),
  type: z.enum(['audio', 'image']),
  provider: z.string(),
  mime: z.string().nullable(),
  licence: z.string(),
  licenceUrl: z.string().nullable(),
  attribution: z.string().nullable(),
  author: z.string().nullable(),
  exactText: z.string().nullable(),
  altText: z.string().nullable(),
  ncLicence: z.boolean(),
  aiGenerated: z.boolean(),
  /** For hotlinked images: the remote URL. For stored audio: null (use /api/media/:id/file). */
  url: z.string().nullable(),
});
export type MediaAsset = z.infer<typeof mediaAssetSchema>;
