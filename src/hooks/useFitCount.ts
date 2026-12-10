"use client";

import { RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * How many of `total` items can be shown inside `ref`'s element before
 * `overflows(el)` says it no longer fits — start with everything visible,
 * then drop the last item one at a time until it does. Each drop re-renders
 * and re-measures from a layout effect, so the whole loop settles before the
 * browser paints (no flash of the oversized version).
 *
 * The caller renders `count` items plus whatever "+N more" control stands in
 * for the rest *inside* the measured element, so that control's own size is
 * part of what has to fit. `signature` is anything that changes when the
 * items' content (and therefore their widths) changes — the search starts
 * over from "everything visible" whenever it does, and whenever the
 * element's width changes.
 */
export function useFitCount(
  ref: RefObject<HTMLElement | null>,
  total: number,
  signature: string,
  overflows: (el: HTMLElement) => boolean
): number {
  const [state, setState] = useState({ signature, count: total });
  // Derived reset (the documented "adjust state while rendering" pattern):
  // new content means the old search result is stale, so use the full count
  // for this render and queue the matching state.
  let count = state.count;
  if (state.signature !== signature) {
    count = total;
    setState({ signature, count: total });
  }

  // `overflows` is a fresh closure every render on purpose (the callers pass
  // an inline one), so this re-measures after every render, not just when
  // `count` moves — cheap, and it's what catches content that changed size
  // without changing `signature`. Measure-then-adjust is exactly what a
  // layout effect is for: the next count depends on the DOM's real wrapped
  // size, which only exists after rendering.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || count <= 0 || !overflows(el)) return;
    setState({ signature, count: count - 1 });
  }, [ref, count, overflows, signature]);

  const lastWidth = useRef<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const width = el.clientWidth;
      if (lastWidth.current !== null && lastWidth.current !== width) {
        setState((s) => ({ signature: s.signature, count: total }));
      }
      lastWidth.current = width;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, total]);

  return Math.min(count, total);
}
