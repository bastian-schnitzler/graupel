// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was
// not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
/**
 * Line joins without spikes at sharp bends (REQ-916). With the zigzag values of Brussels (KNMI HARMONIE,
 * 9.2 / 7.1 / 8.3 / 9.6 / 5.8 °C) the dashed line of the apparent temperature showed two spikes: its paths had no
 * `stroke-linejoin`, so SVG's default `miter` drew the corner of a dash running over a sharp bend far beyond the line.
 * Every line path of the areas now has one join without a tip, while the dashes keep their time (REQ-572, REQ-579).
 */
import { describe, expect, it } from "vitest";
import { dashAnchorHours, dashPatternPeriod } from "../src/core/paths";
import { LINE_JOIN } from "../src/render/chartArea";
import { renderStaticLayer } from "../src/render/meteogram";
import { createMeteogramScene } from "../src/render/scene";
import { findAll, type VNode } from "../src/render/vnode";
import { ZIGZAG_APPARENT, ZIGZAG_FROM, zigzagInput, zigzagOptions } from "./fixtures/zigzag";

const HOUR = 3_600_000;
/** SVG's default `stroke-miterlimit`: a longer miter is drawn as a bevel. */
const MITER_LIMIT = 4;

const scene = createMeteogramScene(zigzagInput, zigzagOptions);
const layer = renderStaticLayer(scene);

/** Line paths of the areas: stroked paths without fill inside a panel. */
function linePaths(root: VNode): VNode[] {
  const panels = findAll(root, (node) => node.attrs["data-area-id"] !== undefined);
  return panels.flatMap((panel) =>
    findAll(
      panel,
      (node) => node.tag === "path" && node.attrs.fill === "none" && node.attrs.stroke !== undefined && node.attrs.stroke !== "none",
    ),
  );
}

type Point = [number, number];

/** Subpaths of `M`/`L` path data. */
function subpathsOf(d: string): Point[][] {
  const subpaths: Point[][] = [];
  for (const [, command, x, y] of d.matchAll(/([ML])\s*([^\sML]+)\s+([^\sML]+)/g)) {
    if (command === "M" || subpaths.length === 0) subpaths.push([]);
    subpaths[subpaths.length - 1]!.push([Number(x), Number(y)]);
  }
  return subpaths;
}

/** Whether the dash pattern draws at `position` (user units along the path, after `pathLength` scaling). */
function dashOn(dashArray: string | undefined, position: number): boolean {
  if (!dashArray) return true;
  const values = dashArray.trim().split(/[\s,]+/).map(Number);
  const pattern = values.length % 2 === 0 ? values : [...values, ...values];
  const period = pattern.reduce((sum, value) => sum + value, 0);
  let rest = ((position % period) + period) % period;
  for (let index = 0; index < pattern.length; index++) {
    if (rest < pattern[index]!) return index % 2 === 0;
    rest -= pattern[index]!;
  }
  return false;
}

interface Spike {
  testId: string;
  x: number;
  y: number;
  /** How far the corner reaches beyond half the stroke width (user units). */
  overshoot: number;
  /** "up" at a peak, "down" at a trough (y grows downwards). */
  direction: "up" | "down" | "side";
}

/**
 * Corners of a line path that reach beyond half its stroke width: with `miter` (also without the attribute, SVG's
 * default) at every bend a dash runs over (`anyDash`: every bend) whose miter stays within the miter limit; `round`
 * and `bevel` have none.
 */
function spikesOf(path: VNode, anyDash = false): Spike[] {
  const join = (path.attrs["stroke-linejoin"] as string | undefined) ?? "miter";
  if (join !== "miter") return [];
  const strokeWidth = Number(path.attrs["stroke-width"]);
  const dashArray = path.attrs["stroke-dasharray"] as string | undefined;
  const spikes: Spike[] = [];
  for (const points of subpathsOf(String(path.attrs.d))) {
    const lengths = points.slice(1).map((point, index) => Math.hypot(point[0] - points[index]![0], point[1] - points[index]![1]));
    const total = lengths.reduce((sum, length) => sum + length, 0);
    const scale = path.attrs.pathLength !== undefined ? Number(path.attrs.pathLength) / total : 1;
    let along = 0;
    for (let index = 1; index < points.length - 1; index++) {
      along += lengths[index - 1]!;
      const [x, y] = points[index]!;
      const [ax, ay] = points[index - 1]!;
      const [bx, by] = points[index + 1]!;
      const angle = Math.abs(Math.atan2(ay - y, ax - x) - Math.atan2(by - y, bx - x));
      const between = angle > Math.PI ? 2 * Math.PI - angle : angle;
      const ratio = 1 / Math.sin(between / 2);
      if (ratio > MITER_LIMIT || !(anyDash || dashOn(dashArray, along * scale))) continue;
      const overshoot = (strokeWidth / 2) * (ratio - 1);
      const direction = y < ay && y < by ? "up" : y > ay && y > by ? "down" : "side";
      if (overshoot > 0.01) spikes.push({ testId: String(path.attrs["data-testid"]), x, y, overshoot, direction });
    }
  }
  return spikes;
}

describe("line joins at sharp bends (REQ-916)", () => {
  const paths = linePaths(layer);
  const testIds = new Set(paths.map((path) => path.attrs["data-testid"]));

  it("covers every kind of line path of the areas", () => {
    expect([...testIds].sort()).toEqual(
      [
        "apparent-temperature-path",
        "dew-point-path",
        "precip-probability-path",
        "relative-humidity-path",
        "temperature-path",
        "wind-gusts-path",
        "wind-speed-path",
      ].sort(),
    );
  });

  /** The path as drawn before REQ-916: without `stroke-linejoin`, i.e. SVG's default `miter`. */
  const asBefore = (path: VNode): VNode => {
    const attrs = { ...path.attrs };
    delete attrs["stroke-linejoin"];
    return { ...path, attrs };
  };
  const timeOf = ({ x }: Spike) => scene.timeline.xToTimestamp(x);

  it("the reported values bend the dashed apparent temperature so sharply that a miter sticks out (the cause)", () => {
    const apparent = paths.filter((path) => path.attrs["data-testid"] === "apparent-temperature-path");
    const strokeWidth = Number(apparent[0]!.attrs["stroke-width"]);
    // A dash running over the bend at 7.1 °C (between 9.2 and 8.3 °C) ends in a miter far beyond the line.
    const evening = apparent
      .flatMap((path) => spikesOf(asBefore(path), true))
      .filter((spike) => timeOf(spike) > ZIGZAG_FROM && timeOf(spike) < ZIGZAG_FROM + (ZIGZAG_APPARENT.length - 1) * HOUR);
    expect(evening.some(({ direction, overshoot }) => direction === "down" && overshoot > strokeWidth)).toBe(true);
  });

  it("before REQ-916 the dashes on the zigzag day showed spikes up and down", () => {
    const day = paths
      .flatMap((path) => spikesOf(asBefore(path)))
      .filter((spike) => timeOf(spike) >= Date.UTC(2026, 10, 17) && timeOf(spike) < Date.UTC(2026, 10, 18));
    const dashed = day.filter(({ testId }) => ["apparent-temperature-path", "wind-gusts-path"].includes(testId));
    expect(dashed.filter(({ direction, overshoot }) => direction === "up" && overshoot > 0.5).length).toBeGreaterThan(0);
    expect(dashed.filter(({ direction, overshoot }) => direction === "down" && overshoot > 0.5).length).toBeGreaterThan(0);
  });

  it("gives every line path of the areas one join without a tip", () => {
    expect(["round", "bevel"]).toContain(LINE_JOIN);
    for (const path of paths) expect(path.attrs["stroke-linejoin"]).toBe(LINE_JOIN);
    expect(paths.flatMap((path) => spikesOf(path, true))).toEqual([]);
  });

  it("does the same in the dark theme, zoomed and in the fullscreen mode", () => {
    const variants = [
      { theme: "dark" as const },
      { visibleRange: { start: ZIGZAG_FROM - 6 * HOUR, end: ZIGZAG_FROM + 12 * HOUR } },
      { mode: "fullscreen" as const, size: { width: 400, height: 700 } },
    ];
    for (const variant of variants) {
      const other = linePaths(renderStaticLayer(createMeteogramScene(zigzagInput, { ...zigzagOptions, ...variant })));
      expect(other.length).toBeGreaterThan(0);
      for (const path of other) expect(path.attrs["stroke-linejoin"]).toBe(LINE_JOIN);
    }
  });
});

describe("dashes keep their time (REQ-572, REQ-579, REQ-916)", () => {
  const dashed = linePaths(layer).filter((path) => path.attrs["stroke-dasharray"] !== undefined);

  it("keeps the pieces of the dashed lines, their anchors and pathLength", async () => {
    const pieces = dashed.map((path) => ({
      testId: path.attrs["data-testid"],
      d: path.attrs.d,
      pathLength: path.attrs.pathLength,
    }));
    expect(pieces.length).toBeGreaterThan(10);
    await expect(`${JSON.stringify(pieces, null, 1)}\n`).toMatchFileSnapshot("./__snapshots__/zigzag.dash-pieces.json");
  });

  it("starts every piece after the first of a subpath at an anchor time, with whole dash periods", () => {
    const hourWidth = scene.getX(ZIGZAG_FROM + HOUR) - scene.getX(ZIGZAG_FROM);
    for (const testId of ["apparent-temperature-path", "wind-gusts-path"]) {
      const own = dashed.filter((path) => path.attrs["data-testid"] === testId);
      expect(own.length).toBeGreaterThan(5);
      const period = dashPatternPeriod(String(own[0]!.attrs["stroke-dasharray"]))!;
      const anchorHours = dashAnchorHours(hourWidth, period);
      for (const [index, path] of own.entries()) {
        expect(Number.isInteger(Number(path.attrs.pathLength) / period)).toBe(true);
        if (index === 0) continue;
        const [[x]] = subpathsOf(String(path.attrs.d))[0]!;
        const hour = Math.round(scene.timeline.xToTimestamp(x!) / HOUR);
        expect(hour % anchorHours).toBe(0);
      }
    }
  });
});
