import type { AudioCandidate, ImageCandidate } from '@gvs/shared';

/** Where the bytes of an audio candidate come from. Only ever set by our own providers and then signed. */
export interface AudioSource {
  url: string;
  /** The source is Ogg/WebM and must be converted to MP3 before it can be stored. */
  needsConversion: boolean;
}

/**
 * What providers return: the public candidate (candidateId and previewUrl are filled in by the service when
 * it signs the candidate) plus internal data that never reaches the client.
 */
export type RichAudioCandidate = AudioCandidate & {
  source: AudioSource;
  /** False when the provider's terms forbid storing the file (such candidates cannot be attached). */
  cachingAllowed: boolean;
};

export interface ImageSource {
  licenceUrl: string | null;
  /** Unsplash only: the download-tracking endpoint to call when the image is picked. */
  downloadLocation: string | null;
}

export type RichImageCandidate = ImageCandidate & {
  source: ImageSource;
  cachingAllowed: boolean;
};

export type PublicAudioCandidate = AudioCandidate;
export type PublicImageCandidate = ImageCandidate;
