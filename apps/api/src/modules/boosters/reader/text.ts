/**
 * Splits German text into sentences and words. Pure; every result is a pair of UTF-16 offsets into the original
 * string, so the browser can cut the same pieces out of its own copy.
 *
 * Intl.Segmenter alone is not enough: it ends a sentence after "z. B.", "Dr." and "am 3." when a capital follows,
 * which in German is every noun.
 */
export interface TextWord {
  start: number;
  end: number;
  /** As written (abbreviations keep their full stop). */
  surface: string;
  /** Upper case tells nothing here: first word of a sentence, or a word in capitals. */
  caseless: boolean;
}
export interface TextSentence {
  start: number;
  end: number;
  words: TextWord[];
}

/** Abbreviations written with spaces between their parts. The spaces are optional in the text. */
const MULTI = [
  'z. B.',
  'd. h.',
  'u. a.',
  'u. ä.',
  'o. ä.',
  'i. d. R.',
  'i. A.',
  'v. a.',
  's. o.',
  's. u.',
  'u. U.',
  'z. T.',
  'z. Zt.',
  'v. Chr.',
  'n. Chr.',
  'm. E.',
  'u. v. m.',
  'usw. usf.',
];
const SINGLE = new Set(
  (
    'abb abs abt allg art aug bd bspw bzgl bzw ca chr co dez dipl do dr dt ebd etc evtl exkl feb ff fr frl gegr geb ' +
    'gem ggf ggfs hbf hr hrn hrsg inkl ing jan jh jhd jr kap lt max mi mind mio mo mrd nr nov okt orig österr phil ' +
    'pos prof rd resp sa sept so sog st std str tab tel u usf usw uvm verh vgl vors zit zzgl'
  ).split(' '),
);
/** These often stand at the very end of a sentence. */
const MAY_END = new Set('usw usf uvm etc ff chr co jh jhd str hbf'.split(' '));
/** Weekday and month abbreviations and "so", "u", "art", ... are also normal words: only before a number or lower case. */
const ALSO_WORDS = new Set('art co do fr mi mo sa so max pos st tab'.split(' '));
const MONTHS =
  /^(Januar|Jänner|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|Jahrhundert|Jahrtausend|Klasse|Stock|Etage|Platz|Semester|Kapitel|Lektion|Weltkrieg|Geburtstag|Bundesliga|Liga|Woche|Tag|Jahrestag)\b/u;
const BEFORE_ORDINAL = new Set(
  'der die das den dem des am im vom zum zur bis seit ab und oder jeder jede jedes jeden ein eine einen einem einer sein seine seinen ihr ihre ihren mein meine meinen unser'.split(
    ' ',
  ),
);
const CLOSERS = '“”"\'’‘»«›‹)]';
const OPENERS = '„“"\'‚‘’»«›‹([–—-';
/** A wrapped line of plain text (e-mail, PDF) is about this long; shorter lines end where their author ended them. */
const WRAPPED_LINE = 60;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const multiSource = [...MULTI]
  .sort((a, b) => b.length - a.length)
  .map((m) => m.split(' ').map(escapeRe).join('[ \\u00a0\\u202f]?'))
  .join('|');
const MULTI_RE = new RegExp(`(?<![\\p{L}\\p{N}.])(?:${multiSource})`, 'giu');
/**
 * Links and e-mail addresses. The address starts only where a token starts, neither half may contain "@", and the
 * lengths are limited: an open pattern needed hours for a text of many "@" and stopped the server for everybody.
 */
const LINK_RE =
  /(?:https?:\/\/|www\.)[^\s<>"“”„]+|(?<![^\s<>()"“”„,;])[^\s<>()"“”„,;@]{1,64}@[^\s<>()"“”„,;@]{1,253}\.\p{L}{2,63}/giu;
const LETTERS = '[\\p{L}\\p{M}\\p{N}\\u00ad]';
/** Letters joined by hyphens, apostrophes ("geht's") or a gender mark ("Student:innen"); "Ein-" keeps its hyphen. */
const WORD_RE = new RegExp(
  `${LETTERS}+(?:(?:[-‐‑'’](?=${LETTERS})|[*:_](?=in(?:nen)?(?!${LETTERS})))${LETTERS}+)*(?:[-‐‑](?=[\\s,]))?`,
  'gu',
);

type Span = { start: number; end: number };
const spans = (re: RegExp, text: string): Span[] =>
  [...text.matchAll(re)].map((m) => ({ start: m.index, end: m.index + m[0].length }));

const isLower = (c: string) => c !== c.toUpperCase();
const hasLetter = (s: string) => /\p{L}/u.test(s);

/** Offsets after which a new sentence begins. */
function boundaries(text: string, abbreviations: Span[], links: Span[]): number[] {
  const out: number[] = [];
  const inside = (list: Span[], i: number) => list.find((s) => i >= s.start && i < s.end);
  // Somebody who writes no capitals at all: then a small letter after a full stop means nothing.
  const casual = !/\p{Lu}/u.test(text);

  const wordBefore = (i: number) =>
    /[\p{L}\p{M}\p{N}]+$/u.exec(text.slice(Math.max(0, i - 40), i))?.[0] ?? '';

  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '\n') {
      let j = i;
      while (j < text.length && /\s/.test(text[j]!)) j++;
      const gap = text.slice(i, j);
      const lineStart = text.lastIndexOf('\n', i - 1) + 1;
      const line = text.slice(lineStart, i).trim();
      const paragraph = gap.split('\n').length > 2;
      const continues =
        /[,–-]$/.test(line) ||
        line.length >= WRAPPED_LINE ||
        (!casual && isLower(text[j] ?? '') && !/[.!?…:]$/.test(line));
      const listItem = /^(?:[-–•*]\s|\d{1,2}[.)]\s)/.test(text.slice(j, j + 5));
      if (paragraph || listItem || !continues) out.push(j);
      i = j - 1;
      continue;
    }
    if (!'.!?…'.includes(c)) continue;
    if (inside(links, i)) continue;
    let j = i + 1;
    while (j < text.length && '.!?…'.includes(text[j]!)) j++;
    const dots = text.slice(i, j);
    const afterDots = j;
    while (j < text.length && CLOSERS.includes(text[j]!)) j++;
    if (j < text.length && !/\s/.test(text[j]!)) {
      i = j - 1;
      continue;
    }
    let next = j;
    while (next < text.length && /\s/.test(text[next]!)) next++;
    let letter = next;
    while (letter < text.length && OPENERS.includes(text[letter]!)) letter++;
    const following = text[letter] ?? '';
    i = j - 1;
    if (next >= text.length) continue;
    if (text.slice(j, next).includes('\n')) {
      i = j - 1;
      if (dots !== '.' || !SINGLE.has(wordBefore(afterDots - 1).toLowerCase())) out.push(next);
      continue;
    }
    const lower = isLower(following);
    if (dots !== '.') {
      // „Wirklich?“ fragte er. / Nun … ja.
      if (!lower || casual) out.push(next);
      continue;
    }
    const before = wordBefore(afterDots - 1);
    const key = before.toLowerCase();
    const abbreviation = inside(abbreviations, afterDots - 1);
    if (abbreviation) {
      const last = text.slice(abbreviation.start, abbreviation.end).toLowerCase();
      if (/(chr|a|ä|m)\.$/.test(last) && !lower && startsNewSentence(text, letter)) out.push(next);
      continue;
    }
    if (/^\d+$/.test(before)) {
      const lead = text.slice(Math.max(0, afterDots - 60), afterDots - 1 - before.length);
      const previous = /([\p{L}\p{M}]+)\s*$/u.exec(lead)?.[1] ?? '';
      const listNumber = /(?:^|\n)\s*$/.test(lead);
      const ordinal =
        before.length <= 2 &&
        (lower ||
          /\d/.test(following) ||
          BEFORE_ORDINAL.has(previous.toLowerCase()) ||
          listNumber ||
          MONTHS.test(text.slice(letter, letter + 20)));
      if (!ordinal && !(lower && !casual)) out.push(next);
      continue;
    }
    if (/^\p{L}$/u.test(before)) continue; // J. S. Bach
    if (SINGLE.has(key)) {
      if (ALSO_WORDS.has(key) && !lower && !/\d/.test(following)) out.push(next);
      else if (MAY_END.has(key) && !lower && startsNewSentence(text, letter)) out.push(next);
      continue;
    }
    if (!lower || casual) out.push(next);
  }
  return out;
}

/** After "usw." or "v. Chr." a capital may just be a noun. Function words with a capital start a sentence. */
function startsNewSentence(text: string, at: number): boolean {
  return /^(?:Der|Die|Das|Den|Dem|Ein|Eine|Er|Sie|Es|Ich|Wir|Ihr|Du|Man|Dann|Danach|Aber|Und|Doch|Auch|In|Im|Am|Bei|Mit|Nach|Von|Für|Auf|Wenn|Als|Da|Dort|Hier|Heute|So|Dies\p{L}*|Jed\p{L}*|Alle|Viele|Mein\p{L}*|Sein\p{L}*|Unser\p{L}*)(?!\p{L})/u.test(
    text.slice(at, at + 20),
  );
}

export function segmentText(text: string): TextSentence[] {
  // The full stop after a link ends the sentence.
  const links = spans(LINK_RE, text).map((l) => ({
    start: l.start,
    end: l.start + text.slice(l.start, l.end).replace(/[.,;:!?)]+$/, '').length,
  }));
  const abbreviations = spans(MULTI_RE, text);
  const cuts = [...new Set([0, ...boundaries(text, abbreviations, links), text.length])].sort(
    (a, b) => a - b,
  );

  const skip = [...links, ...abbreviations].sort((a, b) => a.start - b.start);
  const found: Span[] = [...abbreviations];
  let s = 0;
  for (const w of spans(WORD_RE, text)) {
    while (s < skip.length && skip[s]!.end <= w.start) s++;
    if (s < skip.length && skip[s]!.start < w.end) continue;
    const surface = text.slice(w.start, w.end);
    if (!hasLetter(surface)) continue;
    const dotted = text[w.end] === '.';
    // An initial ("J. S. Bach") is not a word.
    if (dotted && /^\p{Lu}$/u.test(surface)) continue;
    const key = surface.toLowerCase();
    if (dotted && SINGLE.has(key) && !ALSO_WORDS.has(key)) w.end += 1;
    found.push(w);
  }
  found.sort((a, b) => a.start - b.start);

  const sentences: TextSentence[] = [];
  let k = 0;
  for (let c = 0; c + 1 < cuts.length; c++) {
    let start = cuts[c]!;
    let end = cuts[c + 1]!;
    while (start < end && /\s/.test(text[start]!)) start++;
    while (end > start && /\s/.test(text[end - 1]!)) end--;
    const words: TextWord[] = [];
    while (k < found.length && found[k]!.start < cuts[c + 1]!) {
      const w = found[k++]!;
      const surface = text.slice(w.start, w.end);
      // After a colon or an opening quotation mark a capital can be the start of a sentence, too.
      const lead = text.slice(Math.max(start, w.start - 3), w.start);
      words.push({
        ...w,
        surface,
        caseless:
          words.length === 0 ||
          /[:.!?…]\s*$/.test(lead) ||
          /[„“"»«‚]$/.test(lead) ||
          (surface.length > 1 && surface === surface.toUpperCase()),
      });
    }
    if (end > start) sentences.push({ start, end, words });
  }
  return sentences;
}

/* ------------------------------------------------------------------------ separated verbs ------------------ */

/** Verb prefixes that can stand at the end of the clause. Whether the verb exists is decided by the dictionary. */
export const SEPARABLE_PREFIXES = (
  'ab an auf aus auseinander bei bereit bevor da dabei dafür dagegen daran davon dazu dazwischen durch ein einher ' +
  'empor entgegen entlang entzwei fern fest fort frei gegenüber gleich heim her herab heran herauf heraus herbei ' +
  'herein herum herunter hervor hin hinab hinauf hinaus hinein hinterher hinunter hinweg hinzu hoch kennen klar ' +
  'los mit nach nahe nieder preis rad raus rein statt teil über überein um umher unter voll voran voraus vorbei ' +
  'vorher vor vorüber vorwärts weg weiter wieder zu zurecht zurück zusammen zuvor zuwider'
).split(' ');
const PREFIX_SET = new Set(SEPARABLE_PREFIXES);
/** Words between a verb and its prefix. Without a limit, a text without punctuation takes quadratic time and memory. */
const MAX_DISTANCE = 40;

export interface SeparatedPair {
  /** Indexes into the words of the sentence. */
  verbs: number[];
  prefix: number;
}

/**
 * Places where a verb prefix ends a clause, with the words before it that could be its verb, nearest first.
 * Purely positional; the caller checks each pair against the dictionary.
 */
export function separatedPairs(text: string, sentence: TextSentence): SeparatedPair[] {
  const out: SeparatedPair[] = [];
  let clauseStart = 0;
  sentence.words.forEach((w, i) => {
    const previous = sentence.words[i - 1];
    if (previous && /[,;:.!?()–—]/.test(text.slice(previous.end, w.start))) clauseStart = i;
    if (i === clauseStart || !PREFIX_SET.has(w.surface)) return;
    const next = sentence.words[i + 1];
    const gap = text.slice(w.end, next ? next.start : sentence.end);
    const ends =
      !next ||
      /[,;:.!?()–—]/.test(gap) ||
      /^(und|oder|aber|sowie|denn|sondern)$/.test(next.surface);
    if (!ends) return;
    const verbs: number[] = [];
    for (let j = i - 1; j >= Math.max(clauseStart, i - MAX_DISTANCE); j--) verbs.push(j);
    out.push({ verbs, prefix: i });
  });
  return out;
}
