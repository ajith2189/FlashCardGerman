import { describe, expect, it } from 'vitest';
import { createEmptyCard, fsrs } from 'ts-fsrs';
import { STUDY_PACKAGE_READY } from './index.js';

describe('@gvs/study scaffold', () => {
  it('resolves ts-fsrs (dependency installed for Stream A)', () => {
    const card = createEmptyCard(new Date('2026-01-01T00:00:00Z'));
    const preview = fsrs().repeat(card, new Date('2026-01-01T00:00:00Z'));
    expect(Object.keys(preview)).toHaveLength(4);
    expect(STUDY_PACKAGE_READY).toBe(true);
  });
});
