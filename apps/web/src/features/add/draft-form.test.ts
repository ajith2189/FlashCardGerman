import { expect, it } from 'vitest';
import type { GenerationDraft } from '@gvs/shared';
import { checkedFields, toForm } from './draft-form';

const ai = {
  source: 'ai' as const,
  confidence: 0.4,
  warnings: ['Please confirm.'],
  reference: 'm',
};
const draft = {
  german: 'Zwirbel',
  english: 'swirl',
  wordType: 'noun',
  article: 'der',
  plural: 'Zwirbel',
  infinitive: null,
  cefrLevel: null,
  category: null,
  tags: [],
  usageNotes: null,
  fields: { article: ai, plural: ai, english: ai },
} as unknown as GenerationDraft;

it('a ticked or edited value becomes the user’s; the rest keeps its source', () => {
  const form = { ...toForm(draft), plural: 'Zwirbeln' };
  const fields = checkedFields(draft, form, new Set(['article']));
  expect(fields.article).toEqual({
    source: 'user',
    confidence: 1,
    warnings: [],
    reference: 'Checked by you; suggested by: ai',
  });
  expect(fields.plural).toMatchObject({ source: 'user', reference: null });
  expect(fields.english).toEqual(ai);
  expect(fields.infinitive).toBeUndefined();
});
