import { cn } from '@/lib/cn';

type Article = 'der' | 'die' | 'das';

const colors: Record<Article, string> = { der: 'text-der', die: 'text-die', das: 'text-das' };

/**
 * A German noun with its article. The optional colour is a secondary cue only:
 * the article is always written out (MASTER_PROMPT §6).
 */
export function GermanNoun({
  article,
  word,
  colored = true,
}: {
  article: Article;
  word: string;
  colored?: boolean;
}) {
  return (
    <span lang="de" className="font-semibold">
      <span className={cn(colored && colors[article])}>{article}</span> {word}
    </span>
  );
}
