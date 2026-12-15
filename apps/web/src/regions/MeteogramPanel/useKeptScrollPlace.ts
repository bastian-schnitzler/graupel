// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import type { DaySelection } from "../../state/days.ts";
import { leftEdgeTime, scrollLeftForTime } from "./layout.ts";

/** What the sideways scrolling chart showed when it was last placed or scrolled. */
interface ScrollPlace {
  element: HTMLElement;
  /** The day slider's selection as stored: a new value is the user's new choice. */
  chosen: DaySelection | null;
  chartKey: string;
  range: { start: number; end: number };
  chartWidth: number;
  /** Time (epoch ms) at the chart's left edge. */
  time: number;
}

/**
 * Where the sideways scrolling chart stands (phone and tablet, REQ-554, REQ-742, REQ-750; `active`): the first build
 * starts at the left edge, at the first selected day, and so does a new selection in the day slider (`chosen`, a new
 * value of the stored selection; REQ-583). Every other change of the chart or its time range (`chartKey`, `range`),
 * above all another place (search, favourite, map, location) with its own time zone or start of the data, keeps the time
 * at the left edge, at the nearest edge where it is no longer drawn (REQ-960); so does a reload, which keeps its range.
 * While the next place loads the chart stays as it is (REQ-955). `widthFactor` is the chart's width in screen widths
 * (`portraitChart`), which changes its width without a new range on a tablet. Returns the scroll handler that notes the
 * time the user scrolled to.
 */
export function useKeptScrollPlace(
  scrollRef: RefObject<HTMLElement | null>,
  active: boolean,
  range: { start: number; end: number } | null,
  chartKey: string,
  chosen: DaySelection | null,
  widthFactor: number | undefined,
): () => void {
  const place = useRef<ScrollPlace | null>(null);
  const start = range?.start;
  const end = range?.end;

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element || !active || start === undefined || end === undefined) {
      place.current = null;
      return;
    }
    const now = { start, end };
    // The chart's width as laid out now (its CSS width follows the time range, REQ-585).
    const chartWidth = Math.max(element.scrollWidth, element.clientWidth);
    const previous = place.current;
    const kept = previous !== null && previous.element === element && previous.chosen === chosen;
    if (
      kept &&
      previous.chartKey === chartKey &&
      previous.range.start === start &&
      previous.range.end === end &&
      Math.abs(previous.chartWidth - chartWidth) < 0.5
    ) {
      return;
    }
    element.scrollLeft = kept ? scrollLeftForTime(previous.time, now, chartWidth, element.clientWidth) : 0;
    place.current = {
      element,
      chosen,
      chartKey,
      range: now,
      chartWidth,
      time: leftEdgeTime(now, element.scrollLeft, chartWidth),
    };
  }, [scrollRef, active, start, end, chartKey, chosen, widthFactor]);

  return useCallback(() => {
    const current = place.current;
    const element = scrollRef.current;
    if (!current || element !== current.element) return;
    // The width as laid out now: it may have changed since the chart was placed (its measures settling on a tablet).
    current.time = leftEdgeTime(current.range, element.scrollLeft, Math.max(element.scrollWidth, element.clientWidth));
  }, [scrollRef]);
}
