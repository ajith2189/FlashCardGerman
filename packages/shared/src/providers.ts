/**
 * Provider interfaces (CONTRACT). Implementations live in apps/api/src/modules/{ai,media}/providers/.
 * Everything that talks to the network goes through security/safe-fetch.ts.
 */
import type { z } from 'zod';
import type { AiProviderId, AiTestResult } from './schemas/ai.js';
import type { AudioCandidate, ImageCandidate } from './schemas/media.js';

/** Structural stand-in for the DOM/Node AbortSignal (this package has no DOM or Node typings). */
export interface AbortSignalLike {
  readonly aborted: boolean;
}

export interface AiGenerateInput<T> {
  system: string;
  prompt: string;
  /** The response is ALWAYS re-validated with this schema; invalid output is an error, never trusted. */
  schema: z.ZodType<T>;
  signal?: AbortSignalLike;
}

export interface AiProvider {
  readonly id: AiProviderId;
  readonly model: string;
  generate<T>(input: AiGenerateInput<T>): Promise<{ data: T; model: string; tokens?: number }>;
  testConnection(): Promise<AiTestResult>;
}

export interface AudioProvider {
  readonly id: string;
  /**
   * Human recordings only. Never synthesise speech. For `kind: 'sentence'` return audio only when it was
   * recorded for exactly this sentence; otherwise return an empty list.
   */
  search(query: {
    text: string;
    kind: 'word' | 'sentence';
    signal?: AbortSignalLike;
  }): Promise<AudioCandidate[]>;
  /** Streams the audio bytes for a candidate (used by the API's preview/attach). */
  fetchAudio(
    candidate: AudioCandidate,
    signal?: AbortSignalLike,
  ): Promise<{ body: Uint8Array; mime: string }>;
}

export interface ImageProvider {
  readonly id: string;
  search(query: { q: string; page: number; signal?: AbortSignalLike }): Promise<ImageCandidate[]>;
}
