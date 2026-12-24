import type { Note } from '@gvs/shared';
import { findSeparableVerb, principalForms, separableParticle } from '@gvs/shared';
import type { TextRange, VerbFacts } from '@gvs/shared';

export type SentenceWord = Pick<Note, 'german' | 'infinitive' | 'wordType' | 'grammar'>;

function verbFacts(word: SentenceWord): VerbFacts | null {
  if (word.wordType !== 'verb') return null;
  const { separable } = word.grammar;
  return {
    infinitive: word.infinitive ?? word.german,
    separable: typeof separable === 'boolean' ? separable : null,
    forms: principalForms(word.grammar),
  };
}

/** A sentence with some words marked: bold and underlined, so that the mark does not depend on colour. */
export function MarkedText({ text, ranges }: { text: string; ranges: readonly TextRange[] }) {
  if (ranges.length === 0) return text;
  return (
    <>
      {ranges.map((r, i) => (
        <span key={r.start}>
          {text.slice(ranges[i - 1]?.end ?? 0, r.start)}
          <mark className="rounded bg-accent-soft px-0.5 font-semibold text-text underline decoration-2 underline-offset-4">
            {text.slice(r.start, r.end)}
          </mark>
        </span>
      ))}
      {text.slice(ranges[ranges.length - 1]!.end)}
    </>
  );
}

/** An example sentence; both parts of the note's separable verb are marked if the setting is on. */
export function GermanSentence({
  text,
  word,
  highlight,
}: {
  text: string;
  word: SentenceWord;
  highlight: boolean;
}) {
  const facts = highlight ? verbFacts(word) : null;
  return <MarkedText text={text} ranges={facts ? findSeparableVerb(text, facts) : []} />;
}

/** Explains the marks, once per list. Nothing is shown when no sentence has one. */
export function SeparableLegend({
  sentences,
  word,
  highlight,
}: {
  sentences: readonly string[];
  word: SentenceWord;
  highlight: boolean;
}) {
  const facts = highlight ? verbFacts(word) : null;
  const particle = facts && separableParticle(facts);
  if (!particle || !sentences.some((s) => findSeparableVerb(s, facts).length > 0)) return null;
  const verb = facts.infinitive.replace(/^sich\s+/i, '');
  return (
    <p className="mt-2 text-xs text-muted">
      Marked: the separable verb{' '}
      <span lang="de">
        {particle}·{verb.slice(particle.length)}
      </span>
    </p>
  );
}
