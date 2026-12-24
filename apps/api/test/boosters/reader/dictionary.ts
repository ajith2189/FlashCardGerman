/** A small hand-written dictionary in the kaikki.org format, imported with the real importer. */
type Tags = string[];
const GENDER = { der: 'masculine', die: 'feminine', das: 'neuter' } as const;

const line = (o: Record<string, unknown>) => JSON.stringify({ lang_code: 'de', ...o });
const noun = (
  article: keyof typeof GENDER | null,
  word: string,
  plural: string | null,
  gloss: string,
  extra: { etymology?: number; forms?: [string, Tags][] } = {},
) =>
  line({
    word,
    pos: 'noun',
    ...(extra.etymology ? { etymology_number: extra.etymology } : {}),
    forms: [
      ...(plural ? [{ form: plural, tags: ['plural'] }] : []),
      ...(extra.forms ?? []).map(([form, tags]) => ({ form, tags })),
    ],
    senses: [{ glosses: [gloss], tags: article ? [GENDER[article]] : [] }],
  });
const verb = (
  word: string,
  gloss: string,
  forms: { present?: string; past?: string; participle?: string; other?: string[] } = {},
) =>
  line({
    word,
    pos: 'verb',
    forms: [
      ...(forms.present
        ? [{ form: forms.present, tags: ['present', 'singular', 'third-person'] }]
        : []),
      ...(forms.past ? [{ form: forms.past, tags: ['past'] }] : []),
      ...(forms.participle ? [{ form: forms.participle, tags: ['participle', 'past'] }] : []),
      ...(forms.other ?? []).map((form) => ({
        form,
        tags: ['present', 'first-person', 'singular'],
      })),
    ],
    senses: [{ glosses: [gloss], tags: [] }],
  });
const other = (pos: string, word: string, gloss: string, forms: string[] = []) =>
  line({
    word,
    pos,
    forms: forms.map((form) => ({ form, tags: ['inflected'] })),
    senses: [{ glosses: [gloss], tags: [] }],
  });

export const DICTIONARY = [
  noun('das', 'Haus', 'Häuser', 'house', { forms: [['Häusern', ['dative', 'plural']]] }),
  noun('das', 'Krankenhaus', 'Krankenhäuser', 'hospital'),
  noun('der', 'Kranke', 'Kranken', 'sick person'),
  noun('das', 'Häusermeer', 'Häusermeere', 'sea of houses'),
  noun('das', 'Meer', 'Meere', 'sea'),
  noun('das', 'Schulhaus', 'Schulhäuser', 'schoolhouse'),
  noun('die', 'Schule', 'Schulen', 'school'),
  noun('das', 'Arbeitszimmer', 'Arbeitszimmer', 'study'),
  noun('das', 'Wohnzimmer', 'Wohnzimmer', 'living room'),
  noun('die', 'Arbeit', 'Arbeiten', 'work'),
  noun('das', 'Zimmer', 'Zimmer', 'room'),
  noun('die', 'Freundschaft', 'Freundschaften', 'friendship'),
  noun('der', 'Freund', 'Freunde', 'friend'),
  noun('der', 'Schaft', 'Schäfte', 'shaft'),
  noun('das', 'Kleinod', 'Kleinode', 'gem'),
  noun('das', 'Handtuch', 'Handtücher', 'towel'),
  noun('die', 'Hand', 'Hände', 'hand'),
  noun('der', 'Tuch', 'Tuche', 'made-up masculine cloth', { etymology: 1 }),
  noun('die', 'Haustürklinke', 'Haustürklinken', 'front door handle'),
  noun('die', 'Tür', 'Türen', 'door'),
  noun('die', 'Klinke', 'Klinken', 'handle'),
  noun('der', 'Band', 'Bände', 'volume (book)', { etymology: 1 }),
  noun('das', 'Band', 'Bänder', 'ribbon', { etymology: 2 }),
  noun('das', 'Essen', 'Essen', 'food'),
  noun('der', 'Mai', null, 'May'),
  noun('die', 'Fahrt', 'Fahrten', 'journey'),
  noun('der', 'Fahrer', 'Fahrer', 'agent noun of fahren: driver'),
  noun(null, 'Joghurt', null, 'yoghurt'),
  noun('die', 'Sprache', 'Sprachen', 'language'),
  noun('der', 'Anruf', 'Anrufe', 'call'),
  verb('gehen', 'to go', {
    present: 'geht',
    past: 'ging',
    participle: 'gegangen',
    other: ['gehe'],
  }),
  verb('essen', 'to eat', { present: 'isst', past: 'aß', participle: 'gegessen', other: ['esse'] }),
  verb('rufen', 'to shout', {
    present: 'ruft',
    past: 'rief',
    participle: 'gerufen',
    other: ['rufe'],
  }),
  verb('anrufen', 'to phone', { present: 'ruft an', past: 'rief an', participle: 'angerufen' }),
  verb('fahren', 'to drive', {
    present: 'fährt',
    past: 'fuhr',
    participle: 'gefahren',
    other: ['fahre'],
  }),
  verb('abfahren', 'to depart', { present: 'fährt ab', past: 'fuhr ab', participle: 'abgefahren' }),
  verb('erfahren', 'to find out', { present: 'erfährt', past: 'erfuhr', participle: 'erfahren' }),
  verb('sprechen', 'to speak', { present: 'spricht', past: 'sprach', participle: 'gesprochen' }),
  verb('wohnen', 'to live', { present: 'wohnt', past: 'wohnte', participle: 'gewohnt' }),
  verb('wissen', 'to know', { present: 'weiß', past: 'wusste', participle: 'gewusst' }),
  other('adj', 'krank', 'ill', ['kranken', 'kranke']),
  other('adj', 'weiß', 'white', ['weiße']),
  other('adv', 'heute', 'today'),
  other('adv', 'z. B.', 'e.g.'),
  other('prep', 'an', 'at'),
  other('suffix', '-ung', '-ing'),
  other('suffix', 'haus', 'not a word'),
];
/** The German edition knows a gender that the English one leaves open. */
export const GERMAN_EDITION = [
  noun('das', 'Haus', 'Häuser', 'Gebäude'),
  noun('der', 'Joghurt', 'Joghurts', 'Milchprodukt'),
];
