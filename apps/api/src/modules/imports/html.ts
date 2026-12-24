/**
 * Turns untrusted field HTML (Anki notes, CSV cells) into plain text. Nothing of the markup survives, so there is
 * no HTML to sanitise later. Every loop is linear in the input, whatever the input looks like.
 */
export interface PlainField {
  text: string;
  /** File names from <img src>. */
  images: string[];
  /** File names from [sound:...]. */
  sounds: string[];
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  auml: 'ä',
  ouml: 'ö',
  uuml: 'ü',
  Auml: 'Ä',
  Ouml: 'Ö',
  Uuml: 'Ü',
  szlig: 'ß',
  eacute: 'é',
  egrave: 'è',
  ecirc: 'ê',
  agrave: 'à',
  aacute: 'á',
  acirc: 'â',
  ccedil: 'ç',
  ntilde: 'ñ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  bdquo: '„',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  sbquo: '‚',
  middot: '·',
  bull: '•',
  rarr: '→',
  larr: '←',
  harr: '↔',
  times: '×',
  euro: '€',
  sect: '§',
  deg: '°',
  frac12: '½',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
};

const BLOCK = new Set(
  'br div p li ul ol tr table h1 h2 h3 h4 h5 h6 hr blockquote section article dt dd'.split(' '),
);
/** Elements whose content is dropped together with the tag. */
const DROPPED = new Set(
  'script style svg math iframe object template noscript title head'.split(' '),
);

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,30});/gi, (all, body: string) => {
    if (body[0] !== '#') return Object.hasOwn(ENTITIES, body) ? ENTITIES[body]! : all;
    const hex = body[1] === 'x' || body[1] === 'X';
    const code = parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}

/** Removes control, bidi-override and zero-width characters and broken surrogates; collapses white space. */
export function safeText(s: string): string {
  return s
    .toWellFormed()
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\p{Cc}--[\n\t]]/gv, '')
    .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n[ \n]*/g, '\n')
    .trim();
}

/** Index of the `>` that ends the tag starting at `from`, honouring quoted attribute values; -1 if none. */
function quotedTagEnd(html: string, from: number): number {
  let quote = '';
  for (let i = from; i < html.length; i++) {
    const c = html[i]!;
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '>') return i;
  }
  return -1;
}

function stripTags(html: string, images: string[]): string {
  let out = '';
  let i = 0;
  let quoteAware = true;
  let lower: string | null = null;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) break;
    out += html.slice(i, lt);
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      if (end < 0) return out;
      i = end + 3;
      continue;
    }
    if (!/[a-z/!?]/i.test(html[lt + 1] ?? '')) {
      out += '<';
      i = lt + 1;
      continue;
    }
    let end = quoteAware ? quotedTagEnd(html, lt + 1) : html.indexOf('>', lt);
    if (end < 0 && quoteAware) {
      quoteAware = false; // an unbalanced quote: fall back once, so the scan stays linear
      end = html.indexOf('>', lt);
    }
    if (end < 0) return out; // an unterminated tag hides the rest, as in a browser
    const tag = html.slice(lt + 1, Math.min(end, lt + 4096));
    const name = /^\/?([a-z][a-z0-9]*)/i.exec(tag)?.[1]?.toLowerCase() ?? '';
    i = end + 1;
    if (name === 'img') {
      const src = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(tag);
      const file = src?.[1] ?? src?.[2] ?? src?.[3];
      if (file) images.push(decodeEntities(file));
    }
    if (tag[0] !== '/' && DROPPED.has(name) && !tag.endsWith('/')) {
      lower ??= html.toLowerCase();
      const close = lower.indexOf(`</${name}`, i);
      if (close < 0) return out;
      const gt = html.indexOf('>', close);
      if (gt < 0) return out;
      i = gt + 1;
      continue;
    }
    if (BLOCK.has(name)) out += '\n';
    else if (name === 'td' || name === 'th') out += ' ';
  }
  return out + html.slice(i);
}

/** Drops `[anki:tts ...]...[/anki:tts]`: synthetic speech markup is never imported in any form. */
function dropTts(s: string): string {
  let out = '';
  let i = 0;
  for (;;) {
    const open = s.indexOf('[anki:tts', i);
    if (open < 0) return out + s.slice(i);
    out += s.slice(i, open);
    const close = s.indexOf('[/anki:tts]', open);
    if (close < 0) return out;
    i = close + '[/anki:tts]'.length;
  }
}

export function htmlToPlain(html: string): PlainField {
  const images: string[] = [];
  const sounds: string[] = [];
  let text = decodeEntities(stripTags(html, images));
  text = dropTts(text)
    .replace(/\[sound:([^\]\r\n]{1,512})\]/g, (_all, name: string) => {
      sounds.push(name.trim());
      return ' ';
    })
    // Cloze deletions become their answer; the hint is dropped.
    .replace(/\{\{c\d{1,3}::([^{}]*)\}\}/g, (_all, body: string) => body.split('::')[0]!);
  return { text: safeText(text), images, sounds };
}
