import { spawn } from 'node:child_process';
import { HttpError } from '../../lib/errors.js';

export type AudioFormat = 'mp3' | 'ogg' | 'webm';

/** Detects the container from the bytes (never trusts the remote content type). */
export function sniffAudio(b: Uint8Array): AudioFormat | null {
  if (b.length < 4) return null;
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return 'mp3'; // ID3
  if (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0) return 'mp3'; // MPEG frame sync
  if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return 'ogg'; // OggS
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'webm'; // EBML
  return null;
}

const availability = new Map<string, Promise<boolean>>();

/** True if `<ffmpeg> -version` runs. Cached per binary path. */
export function ffmpegAvailable(bin: string): Promise<boolean> {
  let p = availability.get(bin);
  if (!p) {
    p = new Promise<boolean>((resolve) => {
      try {
        const child = spawn(bin, ['-version'], { stdio: 'ignore' });
        child.on('error', () => resolve(false));
        child.on('exit', (code) => resolve(code === 0));
      } catch {
        resolve(false);
      }
    });
    availability.set(bin, p);
  }
  return p;
}

/** Converts Ogg/WebM to MP3 with an argument array (no shell). Metadata is stripped. */
export function convertToMp3(bin: string, input: Uint8Array, timeoutMs = 30_000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      bin,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        'pipe:0',
        '-vn',
        '-map_metadata',
        '-1',
        '-codec:a',
        'libmp3lame',
        '-q:a',
        '4',
        '-f',
        'mp3',
        'pipe:1',
      ],
      { stdio: ['pipe', 'pipe', 'ignore'] },
    );
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    const fail = () =>
      reject(new HttpError(502, 'Bad Gateway', 'The audio file could not be converted to MP3.'));
    child.stdout.on('data', (c: Buffer) => chunks.push(c));
    child.on('error', () => {
      clearTimeout(timer);
      fail();
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const out = Buffer.concat(chunks);
      if (code === 0 && sniffAudio(out) === 'mp3') resolve(out);
      else fail();
    });
    child.stdin.on('error', () => undefined); // EPIPE when ffmpeg exits early
    child.stdin.end(Buffer.from(input));
  });
}
