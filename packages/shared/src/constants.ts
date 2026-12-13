export const ARTICLES = ['der', 'die', 'das'] as const;
export type Article = (typeof ARTICLES)[number];

export const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
export type CefrLevel = (typeof CEFR_LEVELS)[number];

export const WORD_TYPES = [
  'noun',
  'verb',
  'adjective',
  'adverb',
  'other',
  'phrase',
  'sentence',
] as const;
export type WordType = (typeof WORD_TYPES)[number];

export const INPUT_TYPES = ['word', 'phrase', 'sentence'] as const;
export type InputType = (typeof INPUT_TYPES)[number];

export const CARD_DIRECTIONS = ['en_to_de', 'de_to_en', 'cloze'] as const;
export type CardDirection = (typeof CARD_DIRECTIONS)[number];

export const CARD_STATES = ['new', 'learning', 'review', 'relearning'] as const;
export type CardState = (typeof CARD_STATES)[number];

/** Recommendation / filter categories (MASTER_PROMPT §13). */
export const CATEGORIES = [
  'Everyday German',
  'Survival in Germany',
  'Shopping and supermarkets',
  'Restaurants and food',
  'University',
  'Transportation',
  'Work',
  'Conversation',
  'Frequent verbs',
  'Grammar-related vocabulary',
] as const;

/**
 * Starter deck templates (MASTER_PROMPT §5B). They are created EMPTY: card content comes from the
 * user, the generation pipeline or imports — never invented here.
 */
export const STARTER_DECKS = [
  { key: 'german-a1', name: 'German A1', description: 'Beginner vocabulary (A1).' },
  { key: 'german-a2', name: 'German A2', description: 'Elementary vocabulary (A2).' },
  { key: 'nouns', name: 'Nouns', description: 'Nouns with article and plural.' },
  { key: 'verbs', name: 'Verbs', description: 'Verbs with their key forms.' },
  { key: 'adjectives', name: 'Adjectives', description: 'Adjectives and their comparison forms.' },
  {
    key: 'everyday-german',
    name: 'Everyday German',
    description: 'Words and phrases for daily life.',
  },
  { key: 'university', name: 'University', description: 'Vocabulary for studying in Germany.' },
  { key: 'shopping', name: 'Shopping', description: 'Supermarket, shops and prices.' },
  { key: 'restaurant', name: 'Restaurant', description: 'Eating out and ordering.' },
  {
    key: 'transportation',
    name: 'Transportation',
    description: 'Trains, buses, tickets and directions.',
  },
] as const;
export type StarterKey = (typeof STARTER_DECKS)[number]['key'];
