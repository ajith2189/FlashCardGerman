import { describe, expect, it } from 'vitest';
import type { ConfusablePair, ConfusableWord } from '@gvs/shared';
import { buildQuestions, checkSentence, gapFor, letterDiff, sameWord } from './text';

const wrong = (words: { text: string; ok: boolean }[]) =>
  words.filter((w) => !w.ok).map((w) => w.text);

describe('checking a typed sentence', () => {
  it('ignores case, punctuation and spaces', () => {
    for (const typed of ['Ich kaufe ein Brot.', '  ich kaufe   ein brot ', 'ICH, KAUFE: EIN BROT!'])
      expect(checkSentence('Ich kaufe ein Brot.', typed, false).correct, typed).toBe(true);
    expect(checkSentence('„Wie geht’s?“ – Gut.', 'wie gehts gut', false).correct).toBe(true);
  });

  it('accepts ae, oe, ue and ss only when that is switched on', () => {
    const [s, typed] = ['Schöne Grüße aus Köln', 'schoene Gruesse aus koeln'];
    expect(checkSentence(s, typed, true).correct).toBe(true);
    expect(wrong(checkSentence(s, typed, false).typed)).toEqual(['schoene', 'Gruesse', 'koeln']);
    expect(sameWord('größe', 'grösse', true)).toBe(true);
    // schon is not schön, and "neu" is not a way to write "nü".
    expect(sameWord('schön', 'schon', true)).toBe(false);
    expect(sameWord('israel', 'isräl', true)).toBe(false);
  });

  it('marks exactly the wrong, missing and extra words', () => {
    const c = checkSentence('Ich kaufe heute ein Brot.', 'ich laufe ein rotes Brot', false);
    expect(c.correct).toBe(false);
    expect(wrong(c.expected)).toEqual(['kaufe', 'heute']);
    expect(wrong(c.typed)).toEqual(['laufe', 'rotes']);
    expect(wrong(checkSentence('Das ist gut', 'Das gut ist', false).typed)).toHaveLength(1);
    expect(checkSentence('Das ist gut', 'Das ist ist gut', false).correct).toBe(false);
    expect(checkSentence('Ja.', '', false).correct).toBe(false);
  });
});

describe('confusable words', () => {
  it('marks the differing letters', () => {
    const show = (a: string, b: string) =>
      letterDiff(a, b).map((side) =>
        side.map((s) => (s.differs ? `[${s.text}]` : s.text)).join(''),
      );
    expect(show('schon', 'schön')).toEqual(['sch[o]n', 'sch[ö]n']);
    expect(show('Kaufen', 'laufen')).toEqual(['[K]aufen', '[l]aufen']);
    expect(show('bieten', 'bitten')).toEqual(['bi[e]ten', 'bit[t]en']);
    expect(show('sprechen', 'Haus')).toEqual(['sprechen', 'Haus']);
    expect(show('See', 'See')).toEqual(['See', 'See']);
  });

  it('makes a gap only for the exact form', () => {
    expect(gapFor('lernen', 'Wir lernen, und lernen.')).toBe('Wir _____, und _____.');
    expect(gapFor('lernen', 'Ich lerne.')).toBeNull();
    expect(gapFor('Rat', 'Der Fahrrat und das Rathaus')).toBeNull();
  });

  const word = (german: string, english: string, x: Partial<ConfusableWord> = {}) => ({
    noteId: german + english,
    german,
    english,
    article: null,
    wordType: 'verb' as const,
    lapses: 0,
    examples: [],
    ...x,
  });
  const pair = (a: ConfusableWord, b: ConfusableWord): ConfusablePair => ({
    a,
    b,
    reasons: [],
    contrastNote: null,
  });

  it('asks nothing that both words could answer', () => {
    const learn = word('lernen', 'to learn', {
      examples: [{ german: 'Wir lernen.', english: 'We learn.', author: null, licence: null }],
    });
    const questions = buildQuestions(
      [
        pair(word('Sessel', 'chair'), word('Stuhl', 'a chair; seat')),
        pair(learn, word('lehren', 'to teach')),
        pair(word('See', 'lake', { article: 'der' }), word('See', 'sea', { article: 'die' })),
      ],
      10,
      () => 0,
    );
    expect(questions.map((q) => [q.target.german, q.gap?.text ?? null])).toEqual([
      ['lernen', 'Wir _____.'],
      ['See', null],
    ]);
  });
});
