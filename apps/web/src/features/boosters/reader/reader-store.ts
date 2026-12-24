/**
 * The text being read stays in this browser tab (sessionStorage), per user. It is never saved on the server.
 */
export interface ReaderState {
  text: string;
  /** False while the text is being entered. */
  reading: boolean;
  /** Offset of the sentence at the top of the screen. */
  position: number;
  hideCommon: boolean;
  deckId: string;
}
const PREFIX = 'gvs-reader-';
export const emptyReader: ReaderState = {
  text: '',
  reading: false,
  position: 0,
  hideCommon: false,
  deckId: '',
};

export function loadReader(userId: string): ReaderState {
  try {
    // Somebody else used this tab before: their text goes.
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith(PREFIX) && key !== PREFIX + userId) sessionStorage.removeItem(key);
    const saved: unknown = JSON.parse(sessionStorage.getItem(PREFIX + userId) ?? 'null');
    if (saved && typeof saved === 'object' && typeof (saved as ReaderState).text === 'string')
      return { ...emptyReader, ...saved };
  } catch {
    // Storage is blocked or damaged: start empty.
  }
  return emptyReader;
}

export function saveReader(userId: string, state: ReaderState): void {
  try {
    sessionStorage.setItem(PREFIX + userId, JSON.stringify(state));
  } catch {
    // Without storage the text is only lost on reload.
  }
}

/** Removes every saved text, e.g. on sign-out. */
export function clearReader(): void {
  try {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith(PREFIX)) sessionStorage.removeItem(key);
  } catch {
    // Nothing is stored then.
  }
}
