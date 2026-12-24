import { beforeEach, expect, it } from 'vitest';
import { clearPracticeResults, practiceResultPrefix } from './practice-results';

const keys = () => Object.keys(localStorage).sort();
beforeEach(() => {
  localStorage.clear();
  for (const k of [`${practiceResultPrefix('a')}1`, `${practiceResultPrefix('a')}2`])
    localStorage.setItem(k, '{}');
  localStorage.setItem(`${practiceResultPrefix('b')}1`, '{}');
  localStorage.setItem('other', 'x');
});

it('removes the unsent answers of one user only', () => {
  clearPracticeResults({ userId: 'a' }, localStorage);
  expect(keys()).toEqual([`${practiceResultPrefix('b')}1`, 'other']);
});

it('removes those of everybody else', () => {
  clearPracticeResults({ keep: 'a' }, localStorage);
  expect(keys()).toEqual([
    `${practiceResultPrefix('a')}1`,
    `${practiceResultPrefix('a')}2`,
    'other',
  ]);
});
