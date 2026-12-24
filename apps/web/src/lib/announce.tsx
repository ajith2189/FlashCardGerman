import { useEffect, useState } from 'react';

type Listener = (text: string) => void;
const listeners = new Set<Listener>();

/** Lets a screen reader say something that only appears on the screen. */
export function announce(text: string) {
  for (const l of listeners) l(text);
}

/**
 * The region that is always in the page. Screen readers, VoiceOver above all, often skip a message whose region
 * appears together with its text.
 */
export function Announcer() {
  const [text, setText] = useState('');
  useEffect(() => {
    let timer = 0;
    const listener: Listener = (next) => {
      setText(''); // the same words twice are two messages
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setText(next);
        // Old news must not be found again when somebody reads through the page.
        timer = window.setTimeout(() => setText(''), 5000);
      }, 100);
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      window.clearTimeout(timer);
    };
  }, []);
  return (
    <div aria-live="polite" className="sr-only">
      {text}
    </div>
  );
}
