/** Decodes and parses an untrusted CSV/TSV/text file: BOM, encoding, delimiter, quoting. */
import { parse, CsvError } from 'csv-parse';
import { parse as parseSync } from 'csv-parse/sync';
import { unguardCell } from './cells.js';
import { ImportError } from './errors.js';
import { htmlToPlain } from './html.js';
import type { ImportLimits } from './limits.js';
import { DELIMITERS } from './mapping.js';
import type { CsvSource } from './mapping.js';
import type { SourceRow } from './types.js';

export interface CsvFile {
  source: CsvSource;
  rows: SourceRow[];
  columns: number;
  notices: string[];
}

function decode(buf: Buffer, forced?: CsvSource['encoding']): [CsvSource['encoding'], string] {
  const read = (encoding: CsvSource['encoding'], fatal = false) =>
    new TextDecoder(encoding, { fatal }).decode(buf); // removes the BOM
  if (forced) return [forced, read(forced)];
  if (buf[0] === 0xff && buf[1] === 0xfe) return ['utf-16le', read('utf-16le')];
  if (buf[0] === 0xfe && buf[1] === 0xff) return ['utf-16be', read('utf-16be')];
  if (buf.includes(0)) throw new ImportError('This is not a text file.');
  try {
    return ['utf-8', read('utf-8', true)];
  } catch {
    return ['windows-1252', read('windows-1252')]; // older Excel exports
  }
}

/** The delimiter that splits the first lines most evenly into two or more columns. */
function sniffDelimiter(text: string): CsvSource['delimiter'] {
  let sample = text.slice(0, 64 * 1024);
  if (sample.length < text.length)
    sample = sample.slice(0, sample.lastIndexOf('\n') + 1 || undefined);
  let best: { delimiter: CsvSource['delimiter']; score: number; columns: number } | undefined;
  for (const delimiter of DELIMITERS) {
    let records: string[][];
    try {
      records = parseSync(sample, {
        delimiter,
        relax_column_count: true,
        relax_quotes: true,
        skip_empty_lines: true,
        to: 50,
      }) as string[][];
    } catch {
      continue;
    }
    const counts = new Map<number, number>();
    for (const r of records) counts.set(r.length, (counts.get(r.length) ?? 0) + 1);
    const [columns = 1, hits = 0] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [];
    if (columns < 2) continue;
    const score = hits / records.length;
    if (!best || score > best.score || (score === best.score && columns > best.columns))
      best = { delimiter, score, columns };
  }
  return best?.delimiter ?? ',';
}

const NAMED: Record<string, CsvSource['delimiter']> = {
  tab: '\t',
  comma: ',',
  semicolon: ';',
  pipe: '|',
  '\t': '\t',
  ',': ',',
  ';': ';',
  '|': '|',
};

/** Anki text exports start with `#key:value` lines. Returns the number of those lines and the separator. */
function ankiHeader(text: string): {
  lines: number;
  length: number;
  delimiter?: CsvSource['delimiter'];
} {
  let length = 0;
  let lines = 0;
  let delimiter: CsvSource['delimiter'] | undefined;
  for (;;) {
    const m =
      /^#(separator|html|tags|columns|notetype|deck|guid column|notetype column|deck column|tags column|if matches):([^\r\n]*)(?:\r\n|\n|\r|$)/i.exec(
        text.slice(length, length + 5000),
      );
    if (!m || m[0].length === 0) break;
    if (m[1]!.toLowerCase() === 'separator')
      delimiter = NAMED[m[2]!.toLowerCase().trim()] ?? NAMED[m[2]!];
    length += m[0].length;
    lines++;
  }
  return { lines, length, ...(delimiter && { delimiter }) };
}

export async function readCsv(
  buf: Buffer,
  limits: ImportLimits,
  forced?: CsvSource,
): Promise<CsvFile> {
  if (buf.length > limits.maxCsvBytes)
    throw new ImportError(`The file is larger than ${limits.maxCsvBytes / 1024 / 1024} MB.`);
  const [encoding, decoded] = decode(buf, forced?.encoding);
  const header = ankiHeader(decoded);
  const text = decoded.slice(header.length);
  if (!text.trim()) throw new ImportError('The file is empty.');
  const delimiter = forced?.delimiter ?? header.delimiter ?? sniffDelimiter(text);

  const parser = parse({
    delimiter,
    relax_column_count: true,
    relax_quotes: true,
    skip_empty_lines: false,
    max_record_size: limits.maxFieldChars * 4,
  });
  parser.on('error', () => undefined); // reported through the iterator below
  parser.end(text);

  const records: { n: number; cells: string[] }[] = [];
  let n = header.lines;
  try {
    for await (const cells of parser as AsyncIterable<string[]>) {
      n++;
      if (cells.length > limits.maxColumns)
        throw new ImportError(`Row ${n} has more than ${limits.maxColumns} columns.`);
      if (cells.every((c) => c.trim() === '')) continue; // blank lines still count as rows
      if (records.length > limits.maxRows)
        throw new ImportError(
          `The file has more than ${limits.maxRows} rows. Split it and try again.`,
        );
      records.push({ n, cells });
    }
  } catch (err) {
    if (err instanceof ImportError) throw err;
    if (err instanceof CsvError && err.code === 'CSV_QUOTE_NOT_CLOSED')
      throw new ImportError(
        `A quotation mark is opened but never closed after row ${n}. Correct the file and try again.`,
      );
    if (err instanceof CsvError && err.code === 'CSV_MAX_RECORD_SIZE')
      throw new ImportError(
        `Row ${n + 1} is too long. A quotation mark may not be closed there. Correct the file and try again.`,
      );
    throw new ImportError(`The file could not be read after row ${n}.`);
  }
  if (records.length === 0) throw new ImportError('The file is empty.');

  const counts = new Map<number, number>();
  for (const r of records) counts.set(r.cells.length, (counts.get(r.cells.length) ?? 0) + 1);
  const usual = [...counts].sort((a, b) => b[1] - a[1])[0]![0];
  const columns = Math.max(...counts.keys());

  const rows = records.map(({ n: number, cells }): SourceRow => {
    const plain = cells.map((c) => htmlToPlain(unguardCell(c).slice(0, limits.maxFieldChars)));
    return {
      n: number,
      type: '',
      text: plain.map((p) => p.text.slice(0, limits.maxFieldText).toWellFormed()),
      images: cells.map(() => null),
      sounds: plain.map((p) => p.sounds.length > 0),
      tags: [],
      cards: [],
      ...(cells.length !== usual && {
        warning: `This row has ${cells.length} columns, most rows have ${usual}.`,
      }),
    };
  });
  const notices =
    encoding === 'windows-1252' && !forced
      ? ['The file is not UTF-8. It was read as Windows-1252; check the umlauts in the preview.']
      : [];
  return { source: { delimiter, encoding }, rows, columns, notices };
}
