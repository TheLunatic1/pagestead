/** How close to an edge (px) the pointer must be for the list to start moving. */
export const SCROLL_ZONE = 40;
/** Pixels per second at the edge itself; beyond the edge it does not get faster. */
export const SCROLL_MAX = 900;

/**
 * Scroll speed in px/s for a pointer at `y` over a list spanning `top`..`bottom`:
 * zero in the middle, growing linearly with how deep the pointer is in an edge zone.
 * Negative scrolls up.
 */
export function scrollSpeed(y: number, top: number, bottom: number): number {
  const zone = Math.min(SCROLL_ZONE, (bottom - top) / 3);
  if (zone <= 0) return 0;
  const intoTop = top + zone - y;
  if (intoTop > 0) return -SCROLL_MAX * Math.min(1, intoTop / zone);
  const intoBottom = y - (bottom - zone);
  if (intoBottom > 0) return SCROLL_MAX * Math.min(1, intoBottom / zone);
  return 0;
}

export interface AutoScroll {
  /** Tell it where the pointer is; call on every move. */
  point(y: number): void;
  stop(): void;
}

/**
 * Keeps a list scrolling while something is dragged near its top or bottom edge. Driven
 * by animation frames and elapsed time, so it is as smooth as the display and the same
 * speed on every refresh rate. `onScroll` runs after each step: the row under a pointer
 * that is not moving has changed.
 */
export function autoScroll(element: HTMLElement, onScroll: () => void): AutoScroll {
  let y: number | null = null;
  let frame = 0;
  let last = 0;
  /** Fractions of a pixel carried over, so slow speeds still move. */
  let carry = 0;

  const step = (now: number) => {
    frame = 0;
    if (y === null) return;
    const box = element.getBoundingClientRect();
    const speed = scrollSpeed(y, box.top, box.bottom);
    if (speed === 0) {
      last = 0;
      carry = 0;
      return;
    }
    const elapsed = last === 0 ? 16 : Math.min(64, now - last);
    last = now;
    carry += (speed * elapsed) / 1000;
    const whole = Math.trunc(carry);
    if (whole !== 0) {
      carry -= whole;
      const before = element.scrollTop;
      element.scrollTop = before + whole;
      if (element.scrollTop !== before) onScroll();
    }
    frame = requestAnimationFrame(step);
  };

  return {
    point(next) {
      y = next;
      if (frame === 0) frame = requestAnimationFrame(step);
    },
    stop() {
      y = null;
      cancelAnimationFrame(frame);
      frame = 0;
      last = 0;
      carry = 0;
    },
  };
}
