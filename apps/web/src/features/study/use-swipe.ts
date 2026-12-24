import { useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { isHorizontalDrag, swipeDirection, type SwipeDirection } from '@/lib/study/swipe';

export interface SwipeHandlers {
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (e: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (e: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => void;
}

/**
 * Pointer-event swipe (mouse, touch and pen). Reports the live horizontal offset for the drag animation and
 * calls `onSwipe` once when a drag ends as a swipe. The element needs `touch-action: pan-y` so the browser keeps
 * vertical scrolling but hands horizontal drags to us; while a horizontal drag is active the pointer is captured,
 * so the page does not scroll.
 */
export function useSwipe(onSwipe: (direction: SwipeDirection) => void, enabled: boolean) {
  const start = useRef<{ x: number; y: number; t: number; id: number } | null>(null);
  const dragged = useRef(false);
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);

  const reset = () => {
    start.current = null;
    setDx(0);
    setDragging(false);
  };

  const handlers: SwipeHandlers = {
    onPointerDown(e) {
      // First of all: after a swipe the next card is not swipeable yet, but a tap on it must count.
      dragged.current = false;
      if (!enabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
      start.current = { x: e.clientX, y: e.clientY, t: e.timeStamp, id: e.pointerId };
    },
    onPointerMove(e) {
      const s = start.current;
      if (!s || s.id !== e.pointerId) return;
      const ddx = e.clientX - s.x;
      const ddy = e.clientY - s.y;
      if (!dragging) {
        if (!isHorizontalDrag(ddx, ddy)) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        setDragging(true);
      }
      dragged.current = true;
      setDx(ddx);
    },
    onPointerUp(e) {
      const s = start.current;
      if (!s || s.id !== e.pointerId) return;
      const direction = swipeDirection(e.clientX - s.x, e.clientY - s.y, e.timeStamp - s.t);
      reset();
      if (direction) onSwipe(direction);
    },
    onPointerCancel: reset,
  };

  return {
    handlers,
    dx,
    dragging,
    /** True right after a drag, so the click that follows it must not flip the card. */
    wasDragged: () => dragged.current,
  };
}
