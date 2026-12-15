// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Symbol of "reset models" (REQ-974): a chain link at full size with a cross over its lower right corner. A mask cuts a
 * circle out of the link around the cross, so no disc in a background colour is drawn; the old circular arrow is gone.
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ResetIcon } from "../src/icons/index.ts";

const LINK = [
  "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71",
  "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
];
const CROSS = "M17.3 17.3l4.4 4.4M21.7 17.3l-4.4 4.4";

afterEach(cleanup);

describe("ResetIcon (REQ-974)", () => {
  it("draws the chain link at full size and the cross in the lower right corner", () => {
    const { container } = render(<ResetIcon />);
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg.getAttribute("stroke")).toBe("currentColor");
    expect(svg.getAttribute("stroke-width")).toBe("1.8");
    expect(svg.getAttribute("stroke-linecap")).toBe("round");
    expect(svg.getAttribute("stroke-linejoin")).toBe("round");
    const link = [...svg.querySelectorAll("g.icon__link path")].map((p) => p.getAttribute("d"));
    expect(link).toEqual(LINK);
    const cross = svg.querySelector("path.icon__cross")!;
    expect(cross.getAttribute("d")).toBe(CROSS);
    expect(cross.getAttribute("stroke-width")).toBe("2.2");
  });

  it("cuts the link out around the cross with a mask, not with a visible disc", () => {
    const { container } = render(<ResetIcon />);
    const svg = container.querySelector("svg")!;
    const mask = svg.querySelector("mask")!;
    const hole = mask.querySelector("circle")!;
    expect([hole.getAttribute("cx"), hole.getAttribute("cy"), hole.getAttribute("r")]).toEqual(["19.5", "19.5", "4.5"]);
    expect(hole.getAttribute("fill")).toBe("black");
    expect(svg.querySelector("g.icon__link")!.getAttribute("mask")).toBe(`url(#${mask.id})`);
    // Only the mask holds a circle: nothing drawn in a background colour.
    expect(svg.querySelectorAll("circle")).toHaveLength(1);
    // The cross is not masked.
    expect(svg.querySelector("path.icon__cross")!.closest("[mask]")).toBeNull();
  });

  it("no longer draws the circular arrow", () => {
    const { container } = render(<ResetIcon />);
    const all = [...container.querySelectorAll("path")].map((p) => p.getAttribute("d") ?? "");
    expect(all.some((d) => d.includes("a8 8"))).toBe(false);
    expect(all).not.toContain("M4 4v5h5");
  });

  it("gives every instance its own mask id", () => {
    const { container } = render(
      <>
        <ResetIcon />
        <ResetIcon />
      </>,
    );
    const ids = [...container.querySelectorAll("mask")].map((m) => m.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});
