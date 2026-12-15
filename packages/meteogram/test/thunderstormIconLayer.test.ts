// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was
// not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
/**
 * Thunderstorm glyphs (REQ-924): exactly one glyph per slot, the large bolt (Lucide "zap") or the bolt
 * with a cloud (Lucide "cloud-lightning"), never the hail cloud; circle, colours, tooltip hooks and data-weather-code
 * stay, data-thunderstorm-symbol is new.
 */
import { describe, expect, it } from "vitest";
import { DARK_THEME, LIGHT_THEME } from "../src/core/theme";
import type { ThunderstormSymbol } from "../src/core/thunderstormIcons";
import { canonicalTimestamp } from "../src/core/timeline";
import { meteogramToSvgString, renderStaticLayer } from "../src/render/meteogram";
import { createMeteogramScene } from "../src/render/scene";
import { thunderstormIconLayer, type ThunderstormIcon } from "../src/render/thunderstormIconLayer";
import { findAll, type VNode } from "../src/render/vnode";
import { STORMS, STORM_START, thunderstormInput, thunderstormOptions } from "./fixtures/thunderstorm";

const HOUR = 3_600_000;
const glyphsOf = (node: VNode) => findAll(node, (child) => child.tag === "svg");
const classOf = (node: VNode) => String(node.attrs.class);
const icons = (root: VNode) => findAll(root, (node) => node.attrs["data-testid"] === "thunderstorm-icon");

describe("thunderstormIconLayer (REQ-924)", () => {
  const scene = createMeteogramScene(thunderstormInput, thunderstormOptions);

  /** One icon per symbol and code, as the core hands them over. */
  const handed = ([95, 96, 99] as const).flatMap((code, index) =>
    (["bolt", "cloud"] as ThunderstormSymbol[]).map((symbol, offset): ThunderstormIcon => {
      const start = STORM_START + (index * 2 + offset) * 8 * HOUR;
      return { id: `${code}-${symbol}`, start, end: start + 8 * HOUR, center: start + 4 * HOUR, code, symbol };
    }),
  );
  const layer = (theme = LIGHT_THEME) =>
    thunderstormIconLayer({
      icons: handed,
      top: 100,
      getX: scene.getX,
      layout: scene.pixelLayout,
      instance: "embedded",
      theme,
    });

  it("draws exactly one glyph per slot: zap for bolt, cloud-lightning for cloud", () => {
    const groups = layer();
    expect(groups).toHaveLength(handed.length);
    for (const [index, group] of groups.entries()) {
      const glyphs = glyphsOf(group);
      expect(glyphs).toHaveLength(1);
      const expected = handed[index]!.symbol === "bolt" ? "lucide-zap" : "lucide-cloud-lightning";
      expect(classOf(glyphs[0]!)).toBe(`lucide ${expected}`);
    }
  });

  it.each([96, 99])("draws no hail cloud for code %s", (code) => {
    for (const group of layer().filter((node) => node.attrs["data-weather-code"] === code)) {
      expect(glyphsOf(group).map(classOf)).not.toContain("lucide lucide-cloud-hail");
      expect(glyphsOf(group)).toHaveLength(1);
    }
  });

  it("keeps code, interval, position and circle and adds data-thunderstorm-symbol", () => {
    const [first] = layer();
    expect(first!.attrs).toMatchObject({
      "data-testid": "thunderstorm-icon",
      "data-weather-code": 95,
      "data-thunderstorm-symbol": "bolt",
      "data-interval-start": canonicalTimestamp(handed[0]!.start),
      "data-interval-end": canonicalTimestamp(handed[0]!.end),
      "data-center-x": scene.getX(handed[0]!.center),
      "data-render-mode": "embedded",
      transform: `translate(${scene.getX(handed[0]!.center)}, ${100 + 11 * scene.pixelLayout.windIconScaleY})`,
    });
    expect(layer().map((node) => node.attrs["data-thunderstorm-symbol"])).toEqual(handed.map((icon) => icon.symbol));
    const circles = findAll(first!, (node) => node.tag === "circle");
    expect(circles).toHaveLength(1);
    expect(circles[0]!.attrs).toMatchObject({ r: "8", fill: LIGHT_THEME.thunderstormIcon.background });
  });

  it.each([
    ["light", LIGHT_THEME],
    ["dark", DARK_THEME],
  ] as const)("draws both glyphs in the colours of the %s theme, in the same box", (_name, theme) => {
    const colors = theme.thunderstormIcon;
    for (const group of layer(theme)) {
      const [circle] = findAll(group, (node) => node.tag === "circle");
      expect(circle!.attrs).toMatchObject({ fill: colors.background, stroke: colors.outline });
      const [glyph] = glyphsOf(group);
      expect(glyph!.attrs).toMatchObject({ stroke: colors.glyph, width: 14, height: 14, x: -7, y: -7, viewBox: "0 0 24 24" });
      // The large bolt is filled so it reads at icon size; the cloud stays a line icon.
      expect(glyph!.attrs.fill).toBe(group.attrs["data-thunderstorm-symbol"] === "bolt" ? colors.glyph : "none");
    }
  });
});

describe("thunderstorm symbols in the chart (REQ-924)", () => {
  it("draws each storm of the fixture with the symbol of its slot", () => {
    const scene = createMeteogramScene(thunderstormInput, thunderstormOptions);
    const drawn = icons(renderStaticLayer(scene));
    expect(drawn.map((node) => [node.attrs["data-weather-code"], node.attrs["data-thunderstorm-symbol"]])).toEqual(
      STORMS.map((storm) => [storm.code, storm.symbol]),
    );
    for (const node of drawn) expect(glyphsOf(node)).toHaveLength(1);
  });

  it("writes the symbols into the SVG markup, light and dark, without the hail cloud", () => {
    for (const theme of ["light", "dark"] as const) {
      const markup = meteogramToSvgString(thunderstormInput, { ...thunderstormOptions, theme });
      expect(markup.match(/data-thunderstorm-symbol="bolt"/g)).toHaveLength(3);
      expect(markup.match(/data-thunderstorm-symbol="cloud"/g)).toHaveLength(2);
      expect(markup.match(/lucide-zap/g)).toHaveLength(3);
      expect(markup.match(/lucide-cloud-lightning/g)).toHaveLength(2);
      expect(markup).not.toContain("cloud-hail");
    }
  });
});
