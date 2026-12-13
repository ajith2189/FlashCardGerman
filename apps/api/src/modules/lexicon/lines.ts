import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import type { Readable } from 'node:stream';

/**
 * Streams the lines of a (possibly compressed) text file without loading it into memory.
 * `.gz` is read with zlib, `.bz2` through the system `bzip2 -dc`, `-` reads stdin.
 * Memory use is one line at a time (RESEARCH §1.4: the raw Wiktionary file is 25 GB uncompressed).
 */
export async function* openLines(path: string): AsyncGenerator<string> {
  // Lazy: the stream is only opened when iteration starts (readline loses lines emitted before that).
  let input: Readable;
  let child: ChildProcess | undefined;
  if (path === '-') input = process.stdin;
  else if (path.endsWith('.gz')) input = createReadStream(path).pipe(createGunzip());
  else if (path.endsWith('.bz2')) {
    child = spawn('bzip2', ['-dc', path], { stdio: ['ignore', 'pipe', 'inherit'] });
    input = child.stdout!;
  } else input = createReadStream(path);
  const rl = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of rl) yield line;
  } finally {
    rl.close();
    input.destroy();
    child?.kill();
  }
}

export type LineSource = string | AsyncIterable<string> | Iterable<string>;

export function toLines(source: LineSource): AsyncIterable<string> | Iterable<string> {
  return typeof source === 'string' ? openLines(source) : source;
}
