import { describe, expect, it } from 'vitest';
import type { StudyCard } from '@gvs/shared';
import { checkTyped, expectedAnswer, type Expected, type TypingResult } from './typing';

const brot: Expected = { word: 'Brot', article: 'das', noun: true, forms: [] };
const w = (word: string, over: Partial<Expected> = {}): Expected => ({
  word,
  article: null,
  noun: false,
  forms: [],
  ...over,
});
const check = (input: string, answer: Expected, ascii = true) => checkTyped(input, answer, ascii);
const show = (r: TypingResult) =>
  r.diff
    .map((d) => (d.kind === 'same' ? d.text : d.kind === 'extra' ? `[-${d.text}]` : `[+${d.text}]`))
    .join('');

describe('checkTyped', () => {
  it('accepts the exact answer, with stray spaces and punctuation', () => {
    for (const input of ['das Brot', '  das   Brot. ', 'das Bro\u0074'])
      expect(check(input, brot).verdict).toBe('correct');
    expect(check('scho\u0308n', w('schön')).verdict).toBe('correct'); // decomposed ö
  });

  it('points out a small first letter of a noun without counting it as wrong', () => {
    expect(check('das brot', brot)).toMatchObject({ verdict: 'correct', smallNoun: true });
    expect(check('das Brot', brot).smallNoun).toBe(false);
    expect(check('gehen', w('gehen')).smallNoun).toBe(false);
  });

  it('tells a wrong or missing article from a wrong word', () => {
    expect(check('der Brot', brot)).toMatchObject({ verdict: 'article', article: 'wrong' });
    expect(check('Brot', brot)).toMatchObject({ verdict: 'article', article: 'missing' });
    expect(check('ein Brot', brot)).toMatchObject({ verdict: 'article', article: 'missing' });
    expect(check('das Haus', brot)).toMatchObject({ verdict: 'wrong', article: null });
    expect(check('die Brott', brot)).toMatchObject({ verdict: 'spelling', article: 'wrong' });
  });

  it('accepts ae, oe, ue and ss only when enabled, and only in this direction', () => {
    for (const [typed, word] of [
      ['Kaese', 'Käse'],
      ['schoen', 'schön'],
      ['UEbung', 'Übung'],
      ['Strasse', 'Straße'],
    ] as const) {
      expect(check(typed, w(word)).verdict, typed).toBe('correct');
      expect(check(typed, w(word), false).verdict, typed).not.toBe('correct');
    }
    expect(check('Maße', w('Masse')).verdict).not.toBe('correct');
    expect(check('nauä', w('nauae')).verdict).not.toBe('correct');
  });

  it('never takes a missing umlaut for correct: schon is not schön', () => {
    expect(check('schon', w('schön')).verdict).toBe('spelling');
  });

  it('separates small spelling mistakes from other words', () => {
    expect(check('Kartofel', w('Kartoffel')).verdict).toBe('spelling');
    expect(check('Bort', w('Brot')).verdict).toBe('spelling'); // two swapped letters are one mistake
    expect(check('lehren', w('lernen')).verdict).toBe('wrong');
    expect(check('ab', w('an')).verdict).toBe('wrong');
  });

  it('shows the difference letter by letter', () => {
    expect(show(check('das Brott', brot))).toMatch(/^das Brot?\[-t\]t?$/);
    expect(show(check('der Brot', brot))).toBe('d[-er][+as] Brot');
    expect(show(check('Kartofel', w('Kartoffel')))).toMatch(/^Karto(f\[\+f\]|\[\+f\]f)el$/);
    expect(show(check('das brot', brot))).toBe('das Brot');
  });
});

describe('expectedAnswer', () => {
  const card = (direction: StudyCard['direction'], gaps?: [number, number][], text = '') =>
    ({
      direction,
      cloze: gaps ? { text, gaps: gaps.map(([start, end]) => ({ start, end })) } : null,
      note: {
        german: 'anrufen',
        article: null,
        plural: null,
        infinitive: 'anrufen',
        wordType: 'verb',
      },
    }) as unknown as StudyCard;

  it('asks for both parts of a separated verb, in any separation', () => {
    const answer = expectedAnswer(
      card(
        'cloze',
        [
          [3, 7],
          [13, 15],
        ],
        'Er ruft mich an.',
      ),
    )!;
    expect(answer.word).toBe('ruft an');
    for (const input of ['ruft an', 'ruft … an', 'ruft, an', 'ruft ... an'])
      expect(check(input, answer).verdict, input).toBe('correct');
    expect(check('anrufen', answer)).toMatchObject({ verdict: 'spelling', otherForm: true });
  });

  it('asks for a repeated word once, and for nothing on German to English cards', () => {
    expect(
      expectedAnswer(
        card(
          'cloze',
          [
            [0, 4],
            [9, 13],
          ],
          'Brot ist Brot.',
        ),
      )!.word,
    ).toBe('Brot');
    expect(expectedAnswer(card('de_to_en'))).toBeNull();
  });
});
