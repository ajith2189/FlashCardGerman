/**
 * Reads single entries of an untrusted zip file from disk.
 *
 * The central directory says where entries are; nothing else in it is believed. Data is inflated with fflate in
 * small steps (a 16 KB step can expand to at most about 16 MB), counted while streaming, optionally passed through
 * zstd (second limit), and checked against the CRC. Entry names are only compared with an allowlist and are never
 * used as a path, so traversal names have no effect.
 */
import fs from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import zlib from 'node:zlib';
import { Inflate } from 'fflate';
import { ImportError } from './errors.js';
import type { ImportLimits } from './limits.js';

const STEP = 16 * 1024;
const ALLOWED = /^(meta|media|collection\.(anki2|anki21|anki21b)|\d{1,9})$/;

const corrupt = () => new ImportError('The file is damaged or is not a valid Anki package.');
export const tooLarge = () =>
  new ImportError('The package is too large when unpacked, so it was not imported.');

interface Entry {
  method: number;
  crc: number;
  compressedSize: number;
  offset: number;
}

type ReadLimits = Pick<
  ImportLimits,
  'maxEntries' | 'maxTotalBytes' | 'maxRatio' | 'ratioFloorBytes'
>;

/** Where decompressed data goes. */
type Sink = (chunk: Uint8Array) => void | Promise<void>;

/** Shared by all entries of a package. */
interface Budget {
  left: number;
  used: number;
  /** Size of the package file. */
  packed: number;
}

/** Counts one decompression layer. */
class Meter {
  private out = 0;
  constructor(
    private readonly max: number,
    private readonly limits: ReadLimits,
    private readonly budget: Budget,
  ) {}
  /** `input` is the number of compressed bytes really consumed so far. */
  add(bytes: number, input: number) {
    this.out += bytes;
    this.budget.left -= bytes;
    this.budget.used += bytes;
    if (this.out > this.max || this.budget.left < 0) throw tooLarge();
    // Many small entries, each below the floor, are the same bomb as one large entry.
    if (
      this.budget.used > this.limits.ratioFloorBytes &&
      this.budget.used / this.budget.packed > this.limits.maxRatio
    )
      throw tooLarge();
    if (
      this.out > this.limits.ratioFloorBytes &&
      this.out / Math.max(1, input) > this.limits.maxRatio
    )
      throw tooLarge();
  }
}

/** Streaming zstd decoder with back pressure between input steps and an output limit inside each step. */
class ZstdStage {
  private readonly stream = zlib.createZstdDecompress({
    params: { [zlib.constants.ZSTD_d_windowLogMax]: 25 },
  });
  private pending: Uint8Array[] = [];
  private failure: Error | null = null;
  private input = 0;
  private readonly closed: Promise<void>;

  constructor(
    private readonly meter: Meter,
    private readonly sink: Sink,
  ) {
    this.closed = new Promise((resolve) => {
      this.stream.on('end', resolve);
      this.stream.on('close', resolve);
      this.stream.on('error', (err) => {
        this.failure ??= err instanceof ImportError ? err : corrupt();
        resolve();
      });
    });
    this.stream.on('data', (chunk: Buffer) => {
      try {
        this.meter.add(chunk.length, this.input);
        this.pending.push(chunk);
      } catch (err) {
        this.failure ??= err as Error;
        this.stream.destroy(err as Error);
      }
    });
  }

  private async flush() {
    if (this.failure) throw this.failure;
    const chunks = this.pending;
    this.pending = [];
    for (const c of chunks) await this.sink(c);
  }

  async write(chunk: Uint8Array) {
    this.input += chunk.length;
    const written = new Promise<void>((resolve) => this.stream.write(chunk, () => resolve()));
    await Promise.race([written, this.closed]);
    await this.flush();
  }

  async end() {
    this.stream.end();
    await this.closed;
    await this.flush();
  }

  destroy() {
    this.pending = [];
    this.stream.destroy();
  }
}

export class PackageArchive {
  private readonly budget: Budget;

  private constructor(
    private readonly file: FileHandle,
    private readonly entries: Map<string, Entry>,
    private readonly limits: ReadLimits,
    packed: number,
  ) {
    this.budget = { left: limits.maxTotalBytes, used: 0, packed };
  }

  static async open(path: string, limits: ReadLimits): Promise<PackageArchive> {
    const file = await fs.open(path, 'r');
    try {
      return new PackageArchive(
        file,
        await readDirectory(file, limits),
        limits,
        (await file.stat()).size,
      );
    } catch (err) {
      await file.close();
      throw err;
    }
  }

  close() {
    return this.file.close();
  }

  has(name: string) {
    return this.entries.has(name);
  }

  /** True when the budget for the whole package is used up. */
  get exhausted() {
    return this.budget.left < 0;
  }

  /** Decompresses one entry into `sink`. Rejects as soon as a limit is passed. */
  async extract(name: string, opts: { max: number; zstd?: boolean }, sink: Sink): Promise<void> {
    const entry = this.entries.get(name);
    if (!entry) throw corrupt();

    const local = await readAt(this.file, entry.offset, 30);
    if (local.readUInt32LE(0) !== 0x04034b50) throw corrupt();
    const start = entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);

    const meter = new Meter(opts.max, this.limits, this.budget);
    const zstd = opts.zstd
      ? new ZstdStage(new Meter(opts.max, this.limits, this.budget), sink)
      : null;
    const target: Sink = zstd ? (c) => zstd.write(c) : sink;

    let crc = 0;
    let inflated: Uint8Array[] = [];
    let consumed = 0;
    let finished = false;
    const inflate =
      entry.method === 8
        ? new Inflate((chunk, final) => {
            inflated.push(chunk);
            finished ||= final;
          })
        : null;

    try {
      while (consumed < entry.compressedSize) {
        const size = Math.min(STEP, entry.compressedSize - consumed);
        const chunk = await readAt(this.file, start + consumed, size);
        consumed += size;
        if (inflate) {
          try {
            inflate.push(chunk, consumed === entry.compressedSize);
          } catch {
            throw corrupt();
          }
        } else {
          inflated.push(chunk);
        }
        const out = inflated;
        inflated = [];
        for (const c of out) {
          if (c.length === 0) continue;
          meter.add(c.length, consumed);
          crc = zlib.crc32(c, crc);
          await target(c);
        }
      }
      if ((inflate && !finished) || crc !== entry.crc) throw corrupt();
      await zstd?.end();
    } finally {
      zstd?.destroy();
    }
  }

  async readBuffer(name: string, opts: { max: number; zstd?: boolean }): Promise<Buffer> {
    const chunks: Uint8Array[] = [];
    await this.extract(name, opts, (c) => void chunks.push(c));
    return Buffer.concat(chunks);
  }

  async extractToFile(name: string, opts: { max: number; zstd?: boolean }, path: string) {
    const out = await fs.open(path, 'wx', 0o600);
    try {
      await this.extract(name, opts, async (c) => {
        await out.writeFile(c);
      });
    } finally {
      await out.close();
    }
  }
}

async function readAt(file: FileHandle, position: number, length: number): Promise<Buffer> {
  const buf = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await file.read(buf, done, length - done, position + done);
    if (bytesRead === 0) throw corrupt();
    done += bytesRead;
  }
  return buf;
}

/** Zip64 value of a directory record (only used when the 32-bit field is saturated). */
function zip64(extra: Buffer, index: number): number {
  let p = 0;
  while (p + 4 <= extra.length) {
    const size = extra.readUInt16LE(p + 2);
    if (extra.readUInt16LE(p) === 1) {
      const at = p + 4 + index * 8;
      if (at + 8 > p + 4 + size || at + 8 > extra.length) break;
      const v = extra.readBigUInt64LE(at);
      if (v <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(v);
      break;
    }
    p += 4 + size;
  }
  throw corrupt();
}

async function readDirectory(file: FileHandle, limits: ReadLimits): Promise<Map<string, Entry>> {
  const { size } = await file.stat();
  if (size < 22) throw corrupt();
  const tailLength = Math.min(size, 22 + 0xffff);
  const tail = await readAt(file, size - tailLength, tailLength);
  const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0 || eocd + 22 > tail.length) throw corrupt();
  const count = tail.readUInt16LE(eocd + 10);
  const dirSize = tail.readUInt32LE(eocd + 12);
  const dirOffset = tail.readUInt32LE(eocd + 16);
  if (count > limits.maxEntries)
    throw new ImportError(`The package has too many files (the limit is ${limits.maxEntries}).`);
  if (dirOffset + dirSize > size) throw corrupt();

  const dir = await readAt(file, dirOffset, dirSize);
  const entries = new Map<string, Entry>();
  const ranges: [number, number][] = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > dir.length || dir.readUInt32LE(p) !== 0x02014b50) throw corrupt();
    const flags = dir.readUInt16LE(p + 8);
    const method = dir.readUInt16LE(p + 10);
    const crc = dir.readUInt32LE(p + 16);
    let compressedSize = dir.readUInt32LE(p + 20);
    const nameLength = dir.readUInt16LE(p + 28);
    const extraLength = dir.readUInt16LE(p + 30);
    const commentLength = dir.readUInt16LE(p + 32);
    let offset = dir.readUInt32LE(p + 42);
    const end = p + 46 + nameLength + extraLength + commentLength;
    if (end > dir.length) throw corrupt();
    const name = dir.toString('utf8', p + 46, p + 46 + nameLength);
    const extra = dir.subarray(p + 46 + nameLength, p + 46 + nameLength + extraLength);
    // The zip64 field lists only the saturated values, in this order.
    let slot = dir.readUInt32LE(p + 24) === 0xffffffff ? 1 : 0;
    if (compressedSize === 0xffffffff) compressedSize = zip64(extra, slot++);
    if (offset === 0xffffffff) offset = zip64(extra, slot);
    p = end;

    if (!ALLOWED.test(name)) continue; // never read, never written anywhere
    if (flags & 1) throw new ImportError('The package is password protected.');
    if (method !== 0 && method !== 8) throw corrupt();
    if (entries.has(name)) throw corrupt(); // two answers to "which collection?" is an attack or damage
    if (offset + 30 + compressedSize > size) throw corrupt();
    entries.set(name, { method, crc, compressedSize, offset });
    ranges.push([offset, offset + 30 + compressedSize]);
  }
  // Overlapping entries (one compressed blob counted many times) are how small zip bombs are built.
  ranges.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ranges.length; i++) if (ranges[i]![0] < ranges[i - 1]![1]) throw corrupt();
  return entries;
}
