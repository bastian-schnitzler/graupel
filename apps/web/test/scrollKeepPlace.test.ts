// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The sideways scrolling chart keeps its days across a change of place (REQ-960): the time at the left edge is carried
 * over by time, not by pixels, into the new place's time range, which may start elsewhere (another time zone, another
 * start of the data); where the time is no longer drawn the chart stands at its nearest edge.
 */
import { describe, expect, it } from "vitest";
import { leftEdgeTime, portraitChart, scrollLeftForTime } from "../src/regions/MeteogramPanel/layout.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Yesterday 00:00 UTC of a fixed day. */
const START = Date.UTC(2026, 9, 27);
/** Screen width of an iPhone 13 (CSS px). */
const SCREEN = 390;

/** The chart of `range` as a phone in portrait draws it: its width in CSS px. */
const widthOf = (range: { start: number; end: number }) => SCREEN * portraitChart(range).widthFactor;

describe("leftEdgeTime (REQ-960)", () => {
  const range = { start: START, end: START + 18 * DAY };
  const width = widthOf(range);

  it("is the range's start at the left edge and moves by the days per pixel", () => {
    expect(leftEdgeTime(range, 0, width)).toBe(START);
    // 4.5 days per screen width: one screen further is 4.5 days later.
    expect(leftEdgeTime(range, SCREEN, width)).toBeCloseTo(START + 4.5 * DAY, -3);
  });

  it("stays at the start without a width or with a negative scroll (overscroll)", () => {
    expect(leftEdgeTime(range, 100, 0)).toBe(START);
    expect(leftEdgeTime(range, -20, width)).toBe(START);
  });
});

describe("scrollLeftForTime (REQ-960)", () => {
  const before = { start: START, end: START + 18 * DAY };
  const beforeWidth = widthOf(before);

  it("puts the same time at the left edge in a range of another time zone", () => {
    // Scrolled to today 06:00 UTC at the left edge.
    const scrollLeft = (30 * HOUR * beforeWidth) / (18 * DAY);
    const time = leftEdgeTime(before, scrollLeft, beforeWidth);
    expect(time).toBeCloseTo(START + 30 * HOUR, -3);
    // The new place is in New York (UTC-4 in October): its days start at 04:00 UTC, its data an hour later.
    const after = { start: START + 4 * HOUR, end: START + 17 * DAY + 4 * HOUR };
    const afterWidth = widthOf(after);
    const left = scrollLeftForTime(time, after, afterWidth, SCREEN);
    // Not the same pixels: the same time.
    expect(Math.abs(left - scrollLeft)).toBeGreaterThan(1);
    expect(leftEdgeTime(after, left, afterWidth)).toBeCloseTo(START + 30 * HOUR, -3);
  });

  it("keeps the pixels where range and width are the same (a reload)", () => {
    const time = leftEdgeTime(before, 512, beforeWidth);
    expect(scrollLeftForTime(time, before, beforeWidth, SCREEN)).toBeCloseTo(512, 6);
  });

  it("stands at the left edge for a time before the new range", () => {
    const after = { start: START + 2 * DAY, end: START + 12 * DAY };
    expect(scrollLeftForTime(START + 30 * HOUR, after, widthOf(after), SCREEN)).toBe(0);
  });

  it("stands at the right edge for a time after the new range, or too late for the left edge", () => {
    const after = { start: START, end: START + 8 * DAY };
    const width = widthOf(after);
    const right = width - SCREEN;
    expect(right).toBeGreaterThan(0);
    // After the range's end.
    expect(scrollLeftForTime(START + 10 * DAY, after, width, SCREEN)).toBe(right);
    // Inside the range, but within the last screen width: the chart's right edge reaches the screen's.
    expect(scrollLeftForTime(START + 7 * DAY, after, width, SCREEN)).toBe(right);
  });

  it("stands at the left edge where the chart is not wider than the screen or has no range", () => {
    const short = { start: START, end: START + 2 * DAY };
    expect(scrollLeftForTime(START + DAY, short, widthOf(short), SCREEN)).toBe(0);
    expect(scrollLeftForTime(START, { start: START, end: START }, 1000, SCREEN)).toBe(0);
    expect(scrollLeftForTime(Number.NaN, before, beforeWidth, SCREEN)).toBe(0);
  });
});
