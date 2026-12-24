import type { SuggestionKind, WeeklyReport } from '@gvs/shared';
import { count, percent, plural } from '@/features/stats/format';

interface SuggestionText {
  title: string;
  /** The numbers behind it. */
  reason: string;
  to: string;
  action: string;
}

/** The rule that chose a suggestion lives in the API; here it gets its words, its reason and its link. */
const TEXTS: Record<SuggestionKind, (r: WeeklyReport) => SuggestionText> = {
  'first-words': () => ({
    title: 'Add your first words',
    reason: 'There are no cards in your decks yet.',
    to: '/add',
    action: 'Add words',
  }),
  restart: () => ({
    title: 'Begin with a short session',
    reason:
      'A break does no harm. Your cards are where you left them, and a few answers are enough.',
    to: '/study',
    action: 'Study',
  }),
  'heavy-week': (r) => ({
    title: 'Take fewer new words for a few days',
    reason: `${plural(r.ahead.due, 'review')} are due in the next 7 days, more than twice as many as you did in either of the last two weeks. Your limit is ${plural(r.now.newCardsPerDay, 'new card')} a day.`,
    to: '/settings',
    action: 'Change the limit',
  }),
  articles: (r) => ({
    title: 'Practise der, die and das',
    reason: `${count(r.articles?.correct ?? 0)} of ${plural(r.articles?.answers ?? 0, 'answer')} in the article trainer were right.`,
    to: '/practice/articles',
    action: 'Open the article trainer',
  }),
  leeches: (r) => ({
    title: 'Get help with difficult words',
    reason: `You keep forgetting ${plural(r.now.leeches, 'word')}. Another way to remember often helps more than another review.`,
    to: '/leeches',
    action: 'Show difficult words',
  }),
  'weak-category': (r) => ({
    title: `Look at your words from “${r.categories.weakest?.name}”`,
    reason: `You remembered ${percent(r.categories.weakest?.ratio ?? 0)} of them; your target is ${percent(r.now.desiredRetention)}.`,
    to: '/stats',
    action: 'See your hardest words',
  }),
  'low-retention': (r) => ({
    title: 'Give the words you have more room',
    reason: `You remembered ${percent(r.figures.retention.ratio ?? 0)} of the words you had learned; your target is ${percent(r.now.desiredRetention)}. Fewer than ${plural(r.now.newCardsPerDay, 'new card')} a day leaves more time for them.`,
    to: '/settings',
    action: 'Change the limit',
  }),
  'more-days': (r) => ({
    title: 'Spread your reviews over one more day',
    reason: `You studied on ${plural(r.figures.activeDays, 'day')}. A few minutes on another day make each session shorter.`,
    to: '/study',
    action: 'Study',
  }),
  'new-words': (r) =>
    r.now.newCards === 0
      ? {
          title: 'Choose a few new words',
          reason: 'There are no new cards left in your decks.',
          to: '/add',
          action: 'Add words',
        }
      : {
          title: 'Allow a few new cards',
          reason: `Nothing is due, and ${plural(r.now.newCards, 'new card')} cannot be studied because your limit is 0 a day.`,
          to: '/settings',
          action: 'Change the limit',
        },
  'keep-going': (r) => ({
    title: 'Keep going like this',
    reason: `${plural(r.figures.reviews, 'review')} on ${plural(r.figures.activeDays, 'day')}, and nothing that needs a change.`,
    to: '/study',
    action: 'Study',
  }),
};

export const suggestionText = (r: WeeklyReport): SuggestionText => TEXTS[r.suggestion](r);
