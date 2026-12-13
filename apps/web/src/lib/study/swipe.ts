import type { Rating } from '@gvs/shared';

/** Distance (px) after which a horizontal drag counts as a swipe, or a shorter one that is fast enough. */
export const SWIPE_DISTANCE = 90;
export const SWIPE_MIN_DISTANCE = 40;
export const SWIPE_VELOCITY = 0.5; // px per ms
/** The drag is horizontal when |dx| is at least this multiple of |dy|. */
export const SWIPE_DOMINANCE = 1.5;

export type SwipeDirection = 'left' | 'right';

export function isHorizontalDrag(dx: number, dy: number): boolean {
  return Math.abs(dx) > 8 && Math.abs(dx) >= Math.abs(dy) * SWIPE_DOMINANCE;
}

/** Decides whether a finished drag is a swipe (reasonable distance, or a short fast flick). */
export function swipeDirection(dx: number, dy: number, durationMs: number): SwipeDirection | null {
  if (!isHorizontalDrag(dx, dy)) return null;
  const velocity = Math.abs(dx) / Math.max(durationMs, 1);
  const enough =
    Math.abs(dx) >= SWIPE_DISTANCE ||
    (Math.abs(dx) >= SWIPE_MIN_DISTANCE && velocity >= SWIPE_VELOCITY);
  if (!enough) return null;
  return dx < 0 ? 'left' : 'right';
}

/** The rating a swipe applies, from the user's mapping (defaults: left = Hard, right = Easy). */
export function ratingForSwipe(
  direction: SwipeDirection,
  mapping: { swipeLeft: Rating; swipeRight: Rating },
): Rating {
  return direction === 'left' ? mapping.swipeLeft : mapping.swipeRight;
}

/** Which rating a drag of `dx` px would apply right now, for the live hint label (null while below the threshold). */
export function previewRatingForDrag(
  dx: number,
  mapping: { swipeLeft: Rating; swipeRight: Rating },
): Rating | null {
  if (Math.abs(dx) < SWIPE_MIN_DISTANCE) return null;
  return ratingForSwipe(dx < 0 ? 'left' : 'right', mapping);
}
