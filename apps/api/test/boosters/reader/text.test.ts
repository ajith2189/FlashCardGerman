import { describe, expect, it } from 'vitest';
import { segmentText, separatedPairs } from '../../../src/modules/boosters/reader/text.js';

const sentences = (text: string) => segmentText(text).map((s) => text.slice(s.start, s.end));
const words = (text: string) => segmentText(text).flatMap((s) => s.words.map((w) => w.surface));

describe('sentences', () => {
  it.each<[string, string[]]>([
    ['Ich gehe. Du bleibst! Warum? Darum.', ['Ich gehe.', 'Du bleibst!', 'Warum?', 'Darum.']],
    ['Obst, z. B. Äpfel, ist gut. Gemüse auch.', ['Obst, z. B. Äpfel, ist gut.', 'Gemüse auch.']],
    ['Das ist z.B. Käse. Gut.', ['Das ist z.B. Käse.', 'Gut.']],
    ['Am 3. Mai fahre ich. Dann nicht.', ['Am 3. Mai fahre ich.', 'Dann nicht.']],
    [
      'Der 2. Weltkrieg endete 1945. Danach war Frieden.',
      ['Der 2. Weltkrieg endete 1945.', 'Danach war Frieden.'],
    ],
    ['Ich bin 30. Er ist 31.', ['Ich bin 30.', 'Er ist 31.']],
    ['Heute kommt Dr. Müller. Er ist Arzt.', ['Heute kommt Dr. Müller.', 'Er ist Arzt.']],
    ['Es kostet ca. 5 Euro. Teuer!', ['Es kostet ca. 5 Euro.', 'Teuer!']],
    ['Brot, Käse usw. Dann gehen wir.', ['Brot, Käse usw.', 'Dann gehen wir.']],
    ['Von J. S. Bach. Schön.', ['Von J. S. Bach.', 'Schön.']],
    ['„Ich komme.“ Sie ging.', ['„Ich komme.“', 'Sie ging.']],
    ['„Komm!“, sagte er. Ich kam.', ['„Komm!“, sagte er.', 'Ich kam.']],
    ['„Wirklich?“ fragte er.', ['„Wirklich?“ fragte er.']],
    ['Nun … ja. Gut …\nEnde', ['Nun … ja.', 'Gut …', 'Ende']],
    ['Es ist so. Ich weiß.', ['Es ist so.', 'Ich weiß.']],
    ['ich komme. bis gleich', ['ich komme.', 'bis gleich']],
    ['Überschrift\n\nEin Text\nüber zwei Zeilen.', ['Überschrift', 'Ein Text\nüber zwei Zeilen.']],
    ['1. Brot\n2. Milch', ['1. Brot', '2. Milch']],
    ['Mehr auf www.beispiel.de. Bis dann.', ['Mehr auf www.beispiel.de.', 'Bis dann.']],
    ['   \n ', []],
  ])('%j', (text, expected) => expect(sentences(text)).toEqual(expected));

  it('keeps a hard-wrapped line together', () => {
    const text =
      'Gestern habe ich in der Stadt einen alten Freund getroffen, der mir ein\nBuch gegeben hat. Schön.';
    expect(sentences(text)).toHaveLength(2);
  });
});

describe('words', () => {
  it.each<[string, string[]]>([
    ['Die E-Mail-Adresse, bitte!', ['Die', 'E-Mail-Adresse', 'bitte']],
    ['Größe, Übung, naïve Café', ['Größe', 'Übung', 'naïve', 'Café']],
    ["Wie geht's? Wie geht’s?", ['Wie', "geht's", 'Wie', 'geht’s']],
    ['Er kam – endlich - an.', ['Er', 'kam', 'endlich', 'an']],
    ['Ein- und Ausgang', ['Ein-', 'und', 'Ausgang']],
    ['Am 3. Mai 2024 um 10:30', ['Am', 'Mai', 'um']],
    ['z. B. Brot, usw.', ['z. B.', 'Brot', 'usw.']],
    ['Student:innen und Lehrer*innen: ja', ['Student:innen', 'und', 'Lehrer*innen', 'ja']],
    ['Mail an a.b@c.de oder https://x.de/Haus?q=1', ['Mail', 'an', 'oder']],
    ['„Haus“ (klein) »Tür«', ['Haus', 'klein', 'Tür']],
  ])('%j', (text, expected) => expect(words(text)).toEqual(expected));

  it('gives offsets into the original text, also for decomposed umlauts', () => {
    const text = 'Zwei  Ha\u0308user\r\nund 👩‍🎓 Türen.';
    for (const s of segmentText(text))
      for (const w of s.words) expect(text.slice(w.start, w.end)).toBe(w.surface);
    expect(words(text)).toEqual(['Zwei', 'Ha\u0308user', 'und', 'Türen']);
  });

  it('knows where a capital letter says nothing', () => {
    const [s] = segmentText('Essen ist gut: Das Essen, sagt er, „Essen macht FROH“.');
    const flags = Object.fromEntries(s!.words.map((w) => [`${w.start}${w.surface}`, w.caseless]));
    expect(flags['0Essen']).toBe(true);
    expect(flags['15Das']).toBe(true);
    expect(flags['19Essen']).toBe(false);
    expect(s!.words.find((w) => w.surface === 'FROH')!.caseless).toBe(true);
  });
});

describe('separated verbs (positions only)', () => {
  const pairs = (text: string) =>
    segmentText(text).flatMap((s) =>
      separatedPairs(text, s).map((p) => [
        s.words[p.prefix]!.surface,
        p.verbs.map((v) => s.words[v]!.surface),
      ]),
    );
  it('looks for a prefix at the end of a clause only', () => {
    expect(pairs('Ich rufe dich morgen an.')).toEqual([['an', ['morgen', 'dich', 'rufe', 'Ich']]]);
    expect(pairs('Er ruft an und fragt.')).toEqual([['an', ['ruft', 'Er']]]);
    expect(pairs('Ich warte an der Tür.')).toEqual([]);
    expect(pairs('Er sagt, sie ruft an.')).toEqual([['an', ['ruft', 'sie']]]);
  });
});

describe('texts made to be slow', () => {
  // One request must not hold up the server for all users. 20,000 characters is the longest text the API accepts.
  it.each([
    '@',
    'a',
    'a@',
    'a@a.',
    'a@a.b',
    'a.',
    'a-',
    'z.',
    'z. B.',
    'www.',
    'www.a ',
    '.',
    '"',
    '\n',
    '1.',
    'an und ',
    'usw. ',
  ])(
    '%j repeated',
    (part) => {
      const text = part.repeat(Math.ceil(20_000 / part.length)).slice(0, 20_000);
      const start = performance.now();
      for (const s of segmentText(text)) separatedPairs(text, s);
      expect(performance.now() - start).toBeLessThan(1500);
    },
    20_000,
  );

  it('still finds addresses and links', () => {
    expect(words('Schreib an anna.b@example.org oder lies www.beispiel.de heute.')).toEqual([
      'Schreib',
      'an',
      'oder',
      'lies',
      'heute',
    ]);
  });
});
