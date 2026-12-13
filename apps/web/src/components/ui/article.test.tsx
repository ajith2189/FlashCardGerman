import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { GermanNoun } from './article';

describe('GermanNoun', () => {
  it('always writes the article, so colour is never the only cue', () => {
    render(<GermanNoun article="das" word="Brot" colored />);
    expect(screen.getByText('das')).toHaveClass('text-das');
    expect(screen.getByText(/Brot/)).toHaveAttribute('lang', 'de');
  });

  it('drops the colour when article colours are off but keeps the article', () => {
    render(<GermanNoun article="die" word="Milch" colored={false} />);
    expect(screen.getByText('die')).not.toHaveClass('text-die');
  });
});
