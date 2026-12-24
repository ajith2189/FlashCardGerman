/** Unsent practice answers live in localStorage, because writing there cannot be lost when the page closes. */
export const PRACTICE_RESULT_PREFIX = 'gvs.practice-result.';

export const practiceResultPrefix = (userId: string) => `${PRACTICE_RESULT_PREFIX}${userId}.`;

/** Removes the unsent answers of one user, or of everybody except `keep`. */
export function clearPracticeResults(
  which: { userId: string } | { keep: string },
  store: Pick<Storage, 'key' | 'length' | 'removeItem'>,
): void {
  const keys = Array.from({ length: store.length }, (_, i) => store.key(i)).filter(
    (k): k is string => k !== null && k.startsWith(PRACTICE_RESULT_PREFIX),
  );
  for (const key of keys)
    if (
      'userId' in which
        ? key.startsWith(practiceResultPrefix(which.userId))
        : !key.startsWith(practiceResultPrefix(which.keep))
    )
      store.removeItem(key);
}
