import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';

const MARGIN = 16;

/** How far to scroll so that the field is inside the part of the page above the on-screen keyboard. */
export function scrollNeeded(
  field: { top: number; bottom: number },
  visible: { offsetTop: number; height: number },
): number {
  const [top, bottom] = [visible.offsetTop, visible.offsetTop + visible.height];
  if (field.bottom + MARGIN > bottom)
    // Never push the top of the field out of view on a very low screen.
    return Math.min(field.bottom + MARGIN - bottom, field.top - top - MARGIN);
  if (field.top - MARGIN < top) return field.top - MARGIN - top;
  return 0;
}

/**
 * Safari on the iPad lays the keyboard over the page without resizing it. While the field has the focus, this scrolls
 * it into the visible part. Returns the covered height, to be added below the content so that there is room to scroll.
 */
export function useKeepVisible(ref: RefObject<HTMLElement | null>): number {
  // An object, so that every report of the browser scrolls again, also when the height is the same.
  const [keyboard, setKeyboard] = useState({ height: 0 });
  useEffect(() => {
    const viewport = window.visualViewport;
    const field = ref.current;
    if (!viewport || !field) return;
    const update = () => {
      const focused = field.contains(document.activeElement);
      const height = Math.round(window.innerHeight - viewport.height * viewport.scale);
      // Small differences are browser bars, not a keyboard.
      setKeyboard({ height: focused && height > 100 ? height : 0 });
    };
    // Not on focusout: a tap on a button below would move that button away before the click arrives. The closing
    // keyboard resizes the viewport anyway.
    viewport.addEventListener('resize', update);
    field.addEventListener('focusin', update);
    return () => {
      viewport.removeEventListener('resize', update);
      field.removeEventListener('focusin', update);
    };
  }, [ref]);
  // Only once the added space is on the page: before that there may be no room to scroll.
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const field = ref.current;
    if (keyboard.height === 0 || !viewport || !field) return;
    const by = scrollNeeded(field.getBoundingClientRect(), viewport);
    if (by !== 0) window.scrollBy({ top: by });
  }, [ref, keyboard]);
  return keyboard.height;
}
