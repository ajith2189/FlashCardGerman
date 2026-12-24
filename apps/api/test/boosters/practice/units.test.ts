import { describe, expect, it } from 'vitest';
import {
  leftOutReason,
  meanings,
  toQuizItem,
  withoutArticleHints,
  type NounRow,
} from '../../../src/modules/boosters/practice/articles.js';
import {
  detectPairs,
  mergeDuplicates,
  type WordRow,
} from '../../../src/modules/boosters/practice/confusables.js';
import { FALSE_FRIENDS } from '../../../src/modules/boosters/practice/false-friends.js';
import { isExactRecording } from '../../../src/modules/boosters/practice/listening.js';
import { pickRound, priority } from '../../../src/modules/boosters/practice/select.js';
import {
  allowedDistance,
  editDistance,
  similarPairs,
} from '../../../src/modules/boosters/practice/similar.js';

/** Small deterministic generator, so that "random" tests repeat exactly. */
function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

describe('choosing a round', () => {
  const now = new Date('2026-12-24T12:00:00Z');
  const h = (answers: boolean[], days = 0) => ({
    answers,
    lastAt: new Date(now.getTime() - days * 86_400_000),
  });

  it('ranks wrong lately > never asked > known, and the newest answer counts most', () => {
    const wrong = priority(h([false, false]), now);
    const unseen = priority(undefined, now);
    const known = priority(h([true, true, true]), now);
    expect(wrong).toBeGreaterThan(unseen);
    expect(unseen).toBeGreaterThan(known);
    expect(priority(h([false, true, true]), now)).toBeGreaterThan(
      priority(h([true, true, false]), now),
    );
    expect(priority(h([true, true], 40), now)).toBeGreaterThan(priority(h([true, true], 1), now));
  });

  it('takes the weakest items, leaves room for others, and repeats nothing', () => {
    const items = Array.from({ length: 100 }, (_, i) => i);
    const picks = Array.from({ length: 20 }, (_, s) =>
      pickRound(items, (i) => (i < 9 ? 5 : 1), 12, seeded(s)),
    );
    for (const p of picks) {
      expect(p).toHaveLength(12);
      expect(new Set(p).size).toBe(12);
      expect(p.filter((i) => i < 9)).toHaveLength(9);
    }
    // The other three differ between rounds.
    expect(new Set(picks.flat()).size).toBeGreaterThan(20);
    expect(pickRound([1, 2], () => 0, 12).sort()).toEqual([1, 2]);
  });
});

describe('article trainer rules', () => {
  const noun = (x: Partial<NounRow>): NounRow & { article: 'der' | 'die' | 'das' } =>
    ({
      id: 'n1',
      german: 'See',
      english: 'lake',
      article: 'der',
      lemma: 'see',
      fieldMeta: {},
      imageAssetId: null,
      audioAssetId: null,
      ...x,
    }) as NounRow & { article: 'der' | 'die' | 'das' };

  it('asks only nouns with a certain article', () => {
    const ai = { article: { source: 'ai', confidence: 0.5 } };
    const e = (article: 'der' | 'die' | 'das' | null, lemma = 'See') => ({
      lemma,
      article,
      english: [],
    });
    expect(leftOutReason(noun({}), [])).toBeNull();
    expect(leftOutReason(noun({ article: null }), [e('der')])).toBe('no-article');
    expect(leftOutReason(noun({ fieldMeta: ai }), [])).toBe('ai-only');
    expect(leftOutReason(noun({ fieldMeta: ai }), [e('der')])).toBeNull();
    expect(leftOutReason(noun({ article: 'das' }), [e('der'), e('die')])).toBe(
      'dictionary-disagrees',
    );
    expect(leftOutReason(noun({}), [e(null)])).toBe('several-articles');
    // Another capitalisation is another word (das Essen is not in question because of "essen").
    expect(leftOutReason(noun({}), [e('das', 'SEE')])).toBeNull();
  });

  it('der See / die See: the other gender is wrong for this meaning, but is explained', () => {
    const lake = noun({});
    const sea = noun({ id: 'n2', article: 'die', english: 'sea; ocean' });
    const item = toQuizItem(lake, [lake, sea], []);
    expect(item.accepted).toEqual(['der']);
    expect(item.homonyms).toEqual([{ article: 'die', english: 'sea; ocean' }]);
  });

  it('accepts both articles when the meaning is the same', () => {
    const a = noun({ german: 'Joghurt', english: 'yogurt', article: 'der' });
    const b = noun({ german: 'Joghurt', english: 'Yogurt (food)', article: 'das', id: 'n2' });
    expect(toQuizItem(a, [a, b], []).accepted.sort()).toEqual(['das', 'der']);
    const dictionary = [{ lemma: 'Joghurt', article: 'das' as const, english: ['a yogurt', 'x'] }];
    expect(toQuizItem(a, [a], dictionary).accepted.sort()).toEqual(['das', 'der']);
    expect(toQuizItem(a, [a], dictionary).homonyms).toEqual([]);
  });

  it('removes a hint at the article from the English text, but keeps the English word "die"', () => {
    expect(withoutArticleHints('lake (der)')).toBe('lake');
    expect(withoutArticleHints('sea [die See] (large)')).toBe('sea (large)');
    expect(withoutArticleHints('table (m.)')).toBe('table');
    expect(withoutArticleHints('die; dice (for games)')).toBe('die; dice (for games)');
    expect(meanings('The sea; an ocean (large), water')).toEqual(
      new Set(['sea', 'ocean', 'water']),
    );
  });
});

describe('recordings', () => {
  it('must be of exactly this sentence', () => {
    expect(isExactRecording('Das Brot ist frisch.', 'Das Brot ist frisch.')).toBe(true);
    expect(isExactRecording('Das ist scho\u0308n.', 'Das ist sch\u00f6n.')).toBe(true);
    expect(isExactRecording('Das Brot ist frisch.', null)).toBe(true);
    for (const other of ['Das Brot ist frisch!', 'das Brot ist frisch.', 'Brot', ''])
      expect(isExactRecording('Das Brot ist frisch.', other), other).toBe(false);
  });
});

describe('similar spellings', () => {
  it('measures distance with a bound', () => {
    expect(editDistance('lernen', 'lehren', 2)).toBe(2);
    expect(editDistance('schon', 'schön', 2)).toBe(1);
    expect(editDistance('brief', 'breif', 2)).toBe(1);
    expect(editDistance('haus', 'garten', 2)).toBe(3);
  });

  it('finds exactly the pairs that comparing everything with everything finds', () => {
    const random = seeded(7);
    const letters = 'aeinrst';
    const words = [
      ...new Set([
        'lernen',
        'lehren',
        'schon',
        'schön',
        ...Array.from({ length: 700 }, () =>
          Array.from(
            { length: 3 + Math.floor(random() * 9) },
            () => letters[Math.floor(random() * letters.length)],
          ).join(''),
        ),
      ]),
    ];
    const naive: string[] = [];
    for (let i = 0; i < words.length; i++)
      for (let j = i + 1; j < words.length; j++) {
        const [a, b] = [words[i]!, words[j]!];
        const max = allowedDistance(a, b);
        if (max === 0 || a === `${b}in` || b === `${a}in`) continue;
        const d = editDistance(a, b, max);
        if (d <= max) naive.push(`${i}-${j}-${d}`);
      }
    expect(naive.length).toBeGreaterThan(20);
    const found = similarPairs(words).map((p) => `${p.a}-${p.b}-${p.distance}`);
    expect(found.sort()).toEqual(naive.sort());
  });

  it('does not call Lehrer and Lehrerin confusable', () => {
    expect(similarPairs(['lehrer', 'lehrerin'])).toEqual([]);
  });
});

describe('detecting pairs', () => {
  const word = (id: string, german: string, x: Partial<WordRow> = {}): WordRow => ({
    id,
    german,
    english: `meaning of ${german}`,
    article: null,
    wordType: 'verb',
    infinitive: null,
    lapses: 0,
    ...x,
  });
  const wrong = (noteId: string, answer: string, times = 1) => ({
    noteId,
    answer,
    times,
    lastAt: new Date('2026-12-01T10:00:00Z'),
  });
  const run = (rows: WordRow[], answers: ReturnType<typeof wrong>[] = []) => {
    const { words, idOf } = mergeDuplicates(rows);
    return detectPairs(words, idOf, answers);
  };

  it('puts words that were really mixed up first and says which way', () => {
    const rows = [
      word('a', 'lernen'),
      word('b', 'lehren'),
      word('c', 'kaufen', { lapses: 9 }),
      word('d', 'laufen', { lapses: 9 }),
      word('e', 'sprechen'),
      word('f', 'Schloss', { wordType: 'noun', article: 'das' }),
    ];
    const pairs = run(rows, [wrong('e', 'das  schloss.', 2), wrong('e', 'Schloss')]);
    expect(pairs.map((p) => [p.a.german, p.b.german])).toEqual([
      ['sprechen', 'Schloss'],
      ['kaufen', 'laufen'],
      ['lernen', 'lehren'],
    ]);
    expect(pairs[0]!.reasons).toEqual([
      {
        type: 'mixed-up',
        askedNoteId: 'e',
        answeredNoteId: 'f',
        times: 3,
        lastAt: '2026-12-01T10:00:00.000Z',
      },
    ]);
  });

  it('a typed "ae" finds the word with "ä"; the right word with a wrong article is no mix-up', () => {
    const rows = [
      word('a', 'schon', { wordType: 'adverb' }),
      word('b', 'schön', { wordType: 'adjective' }),
      word('c', 'Brot', { wordType: 'noun', article: 'das' }),
    ];
    const pairs = run(rows, [wrong('a', 'schoen'), wrong('c', 'der Brot'), wrong('c', 'xyz')]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.reasons.map((r) => r.type)).toEqual(['mixed-up', 'similar']);
  });

  it('der See / die See is a pair; the same word in two decks is one word', () => {
    const lake = { wordType: 'noun' as const, article: 'der' as const, english: 'lake' };
    const rows = [
      word('a', 'See', lake),
      word('b', 'See', { ...lake, article: 'die', english: 'sea' }),
      word('c', 'See', { ...lake, lapses: 2 }),
    ];
    const pairs = run(rows, [wrong('c', 'die See')]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.a).toMatchObject({ id: 'a', lapses: 2 });
    expect(pairs[0]!.reasons.map((r) => r.type)).toEqual(['mixed-up', 'two-articles']);
  });

  it('false friends need both German words', () => {
    expect(run([word('a', 'bekommen')])).toEqual([]);
    const [pair] = run([word('a', 'bekommen'), word('b', 'werden')]);
    expect(pair!.reasons).toEqual([{ type: 'false-friend', noteId: 'a', english: 'become' }]);
    for (const [german, , meant] of FALSE_FRIENDS) {
      expect(german).toBe(german.toLocaleLowerCase('de'));
      expect(meant).toBe(meant.toLocaleLowerCase('de'));
      expect(german).not.toBe(meant);
    }
  });

  it('stays fast with 5,000 words, also with very similar ones', () => {
    const random = seeded(3);
    const parts =
      'be ver ent er auf ab an ein kom men neh lauf fahr stell setz geb sprech lern lehr en er ung heit keit schaft ig lich'.split(
        ' ',
      );
    const real = Array.from({ length: 5000 }, (_, i) =>
      word(
        String(i).padStart(5, '0'),
        Array.from(
          { length: 2 + Math.floor(random() * 3) },
          () => parts[Math.floor(random() * parts.length)],
        ).join(''),
      ),
    );
    const alike = Array.from({ length: 5000 }, (_, i) =>
      word(String(i), 'wortliste' + i.toString(26).replace(/\d/g, (d) => 'qrstuvwxyz'[Number(d)]!)),
    );
    for (const rows of [real, alike]) {
      const start = performance.now();
      const pairs = run(rows);
      const ms = performance.now() - start;
      console.info(`5,000 words: ${ms.toFixed(0)} ms, ${pairs.length} pairs`);
      expect(ms).toBeLessThan(5000);
    }
  });
});
