import type { GenerationDraft } from '@gvs/shared';

export type Form = {
  german: string;
  english: string;
  wordType: string;
  article: string;
  plural: string;
  infinitive: string;
  cefrLevel: string;
  category: string;
  tags: string;
  usageNotes: string;
};

export const toForm = (d: GenerationDraft): Form => ({
  german: d.german,
  english: d.english,
  wordType: d.wordType,
  article: d.article ?? '',
  plural: d.plural ?? '',
  infinitive: d.infinitive ?? '',
  cefrLevel: d.cefrLevel ?? '',
  category: d.category ?? '',
  tags: d.tags.join(', '),
  usageNotes: d.usageNotes ?? '',
});

/** What the user typed or ticked as checked is the user's statement from now on, no longer the AI's (ADR-019). */
export function checkedFields(
  d: GenerationDraft,
  f: Form,
  confirmed: ReadonlySet<string>,
): GenerationDraft['fields'] {
  const original = toForm(d);
  const out = { ...d.fields };
  for (const key of ['german', 'english', 'article', 'plural', 'infinitive'] as const) {
    const edited = f[key] !== original[key];
    if (!edited && !confirmed.has(key)) continue;
    const before = d.fields[key];
    out[key] = {
      source: 'user',
      confidence: 1,
      warnings: [],
      reference: !edited && before ? `Checked by you; suggested by: ${before.source}` : null,
    };
  }
  return out;
}
