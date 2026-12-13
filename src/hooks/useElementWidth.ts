"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * The live width in pixels of the element the returned callback ref is attached to (0 until it is measured) — for drawing an SVG at its
 * real size, so one viewBox unit is one screen pixel and text keeps its size on a phone instead of shrinking with the picture. A callback
 * ref (not `useRef`) because the element may appear after the first render — a card that opens later, a chart with no data yet.
 */
export function useElementWidth<T extends HTMLElement>() {
  const [element, setElement] = useState<T | null>(null);
  const [width, setWidth] = useState(0);
  const ref = useCallback((el: T | null) => setElement(el), []);
  useEffect(() => {
    if (!element) return;
    const read = () => setWidth(Math.round(element.getBoundingClientRect().width));
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [ref, width] as const;
}
