// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was
// not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
/**
 * Thunderstorm symbols in Chromium (REQ-924), light and dark: the meteogram with five thunderstorms
 * (`test/fixtures/thunderstorm.ts`), three with the large bolt and two with the bolt with a cloud after DEC-195. The
 * chart is rasterised as an image (as the PNG export does) and compared pixel by pixel with a comparison drawing: the
 * same chart whose thunderstorm icons hold only the expected Lucide glyph, written out here from lucide-react 1.44.0.
 * The package keeps no reference pictures (no image files, REQ-097); the SVG snapshots of the unit tests pin the
 * drawing, this test what Chromium paints of it.
 */
import { expect, test, type Page } from "@playwright/test";
import { DARK_THEME, LIGHT_THEME } from "../src/core/theme";
import { meteogramToSvgString } from "../src/render/meteogram";
import { createMeteogramScene } from "../src/render/scene";
import { STORMS, thunderstormInput, thunderstormOptions } from "../test/fixtures/thunderstorm";

const THEMES = { light: LIGHT_THEME, dark: DARK_THEME } as const;
type ThemeName = keyof typeof THEMES;
/** Rasterised at four times the viewBox size, so the 14-unit glyphs have some 56 pixels. */
const SCALE = 4;

/** The glyphs as drawn by Lucide (24 × 24, stroke 1.8 in a 14-unit box); the large bolt filled. */
const GLYPHS = {
  bolt: {
    filled: true,
    paths: [
      "M15.914 4a1.5 1.5 0 00-2.474-1.561l-9 9A1.5 1.5 0 005.5 14h4.002a.5.5 0 01.471.666L8.086 20a1.5 1.5 0 002.475 1.56l9-9A1.5 1.5 0 0018.5 10h-3.997a.5.5 0 01-.472-.667z",
    ],
  },
  cloud: {
    filled: false,
    paths: ["M6 16.326A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 .5 8.973", "m13 12-3 5h4l-3 5"],
  },
  /** The hail cloud the icons carried for 96 and 99 before REQ-924. */
  hail: {
    filled: false,
    paths: [
      "M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242",
      "M16 14v2",
      "M8 14v2",
      "M16 20h.01",
      "M8 20h.01",
      "M12 16v2",
      "M12 22h.01",
    ],
  },
} as const;
type GlyphName = keyof typeof GLYPHS;

function chart(theme: ThemeName) {
  const options = { ...thunderstormOptions, theme };
  const markup = meteogramToSvgString(thunderstormInput, options);
  const height = Number(/viewBox="0 0 1000 ([\d.]+)"/.exec(markup)![1]);
  return { markup, height, background: createMeteogramScene(thunderstormInput, options).theme.background };
}

interface Comparison {
  /** Symbol per icon as drawn. */
  symbols: string[];
  /** Per icon: pixels that differ from the comparison drawing, in a square around the icon. */
  differing: number[];
  /** Per icon: pixels in the glyph colour (the glyph is painted at all). */
  glyphPixels: number[];
  /** Pixels that differ in the whole chart. */
  total: number;
}

/**
 * Rasterises the chart and the comparison drawing, in which every thunderstorm icon holds only the glyphs `glyphsOf`
 * names for its symbol, and counts differing pixels per icon and in the whole chart.
 */
async function compare(page: Page, theme: ThemeName, glyphsOf: Record<"bolt" | "cloud", GlyphName[]>) {
  const { markup, height, background } = chart(theme);
  return page.evaluate(
    async ({ markup, height, background, scale, glyphs, glyphsOf, glyphColor }): Promise<Comparison> => {
      const width = 1000 * scale;
      const pixelHeight = Math.round(height * scale);
      const sized = markup.replace(/^<svg /, `<svg width="${width}" height="${pixelHeight}" `);
      const doc = new DOMParser().parseFromString(sized, "image/svg+xml");
      const icons = [...doc.querySelectorAll('[data-testid="thunderstorm-icon"]')];
      const symbols = icons.map((icon) => icon.getAttribute("data-thunderstorm-symbol") ?? "");
      // Centre of each icon in viewBox units, from its translate().
      const centres = icons.map((icon) => {
        const [, x, y] = /translate\(([\d.]+), ([\d.]+)\)/.exec(icon.getAttribute("transform")!)!;
        return { x: Number(x), y: Number(y) };
      });
      const ns = "http://www.w3.org/2000/svg";
      for (const icon of icons) {
        const box = icon.querySelector("circle")!.parentElement!;
        for (const glyph of [...box.querySelectorAll("svg")]) glyph.remove();
        const symbol = icon.getAttribute("data-thunderstorm-symbol") as "bolt" | "cloud";
        for (const name of glyphsOf[symbol]) {
          const { filled, paths } = glyphs[name];
          const svg = doc.createElementNS(ns, "svg");
          const attrs: Record<string, string> = {
            width: "14", height: "14", viewBox: "0 0 24 24", x: "-7", y: "-7",
            fill: filled ? glyphColor : "none", stroke: glyphColor, "stroke-width": "1.8",
            "stroke-linecap": "round", "stroke-linejoin": "round",
          };
          for (const [key, value] of Object.entries(attrs)) svg.setAttribute(key, value);
          for (const d of paths) svg.appendChild(doc.createElementNS(ns, "path")).setAttribute("d", d);
          box.appendChild(svg);
        }
      }
      const reference = new XMLSerializer().serializeToString(doc);
      const pixels = async (svg: string) => {
        const image = new Image();
        image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = pixelHeight;
        const context = canvas.getContext("2d")!;
        context.fillStyle = background;
        context.fillRect(0, 0, width, pixelHeight);
        context.drawImage(image, 0, 0, width, pixelHeight);
        return context.getImageData(0, 0, width, pixelHeight).data;
      };
      const [drawn, expected] = [await pixels(sized), await pixels(reference)];
      const differs = (index: number) =>
        Math.max(
          Math.abs(drawn[index]! - expected[index]!),
          Math.abs(drawn[index + 1]! - expected[index + 1]!),
          Math.abs(drawn[index + 2]! - expected[index + 2]!),
        ) > 0;
      let total = 0;
      for (let index = 0; index < drawn.length; index += 4) if (differs(index)) total++;
      const glyphRgb = [1, 3, 5].map((offset) => parseInt(glyphColor.slice(offset, offset + 2), 16));
      const differing: number[] = [];
      const glyphPixels: number[] = [];
      for (const { x, y } of centres) {
        let count = 0;
        let glyph = 0;
        // A square of 2 × 10 units around the centre (the circle has radius 8 plus its outline).
        for (let py = Math.round((y - 10) * scale); py < Math.round((y + 10) * scale); py++) {
          for (let px = Math.round((x - 10) * scale); px < Math.round((x + 10) * scale); px++) {
            const index = (py * width + px) * 4;
            if (differs(index)) count++;
            if (glyphRgb.every((value, channel) => Math.abs(drawn[index + channel]! - value) <= 8)) glyph++;
          }
        }
        differing.push(count);
        glyphPixels.push(glyph);
      }
      return { symbols, differing, glyphPixels, total };
    },
    { markup, height, background, scale: SCALE, glyphs: GLYPHS, glyphsOf, glyphColor: THEMES[theme].thunderstormIcon.glyph },
  );
}

for (const theme of Object.keys(THEMES) as ThemeName[]) {
  test.describe(`thunderstorm symbols, ${theme} theme (REQ-924)`, () => {
    test.beforeEach(async ({ page }) => {
      const { markup, height, background } = chart(theme);
      await page.setViewportSize({ width: 1000, height: Math.ceil(height) });
      await page.setContent(
        `<!doctype html><html><body style="margin:0;background:${background}">` +
          `<div id="chart" style="width:1000px;height:${height}px">${markup}</div></body></html>`,
      );
    });

    test("each icon paints exactly its one glyph: the large bolt or the bolt with a cloud", async ({ page }) => {
      const icons = page.locator('#chart [data-testid="thunderstorm-icon"]');
      await expect(icons).toHaveCount(STORMS.length);
      const result = await compare(page, theme, { bolt: ["bolt"], cloud: ["cloud"] });
      expect(result.symbols).toEqual(STORMS.map((storm) => storm.symbol));
      expect(result.symbols).toEqual(expect.arrayContaining(["bolt", "cloud"]));
      expect(result.differing).toEqual(STORMS.map(() => 0));
      expect(result.total).toBe(0);
      // The glyph is painted in the theme's glyph colour; the filled bolt covers more pixels than the line cloud.
      for (const [index, symbol] of result.symbols.entries()) {
        expect(result.glyphPixels[index]).toBeGreaterThan(symbol === "bolt" ? 400 : 100);
      }
      const boltPixels = result.glyphPixels.filter((_, index) => result.symbols[index] === "bolt");
      const cloudPixels = result.glyphPixels.filter((_, index) => result.symbols[index] === "cloud");
      expect(Math.min(...boltPixels)).toBeGreaterThan(Math.max(...cloudPixels));
    });

    test("the comparison notices a swapped symbol and the former hail cloud", async ({ page }) => {
      const swapped = await compare(page, theme, { bolt: ["cloud"], cloud: ["bolt"] });
      for (const count of swapped.differing) expect(count).toBeGreaterThan(300);
      const former = await compare(page, theme, { bolt: ["cloud", "hail"], cloud: ["cloud", "hail"] });
      for (const count of former.differing) expect(count).toBeGreaterThan(100);
    });
  });
}

test("the PNG export paints the thunderstorm symbols (REQ-924)", async ({ page }) => {
  // The demo page serves the built package.
  await page.goto("http://localhost:4173/demo/");
  const result = await page.evaluate(
    async ({ input, options, coreUrl, pngUrl }) => {
      const core = await import(coreUrl);
      const png = await import(pngUrl);
      const host = document.body.appendChild(document.createElement("div"));
      host.style.width = "1000px";
      const meteogram = core.createMeteogram(host, input, options);
      const svg = host.querySelector("svg")! as SVGSVGElement;
      const clone = png.buildExportSvg(svg, 2000, 1000, null) as SVGSVGElement;
      const icons = [...clone.querySelectorAll('[data-testid="thunderstorm-icon"]')].map((icon) => ({
        symbol: icon.getAttribute("data-thunderstorm-symbol"),
        glyphs: [...icon.querySelectorAll("svg")].map((glyph) => glyph.getAttribute("class")),
      }));
      // The PNG itself: the glyph colour appears around each icon.
      const blob: Blob = await png.meteogramToPng(meteogram, { scale: 2 });
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      const rect = svg.getBoundingClientRect();
      const glyphColor = getComputedStyle(svg.querySelector('[data-testid="thunderstorm-icon"] svg')!).stroke;
      const rgb = glyphColor.match(/\d+/g)!.map(Number);
      const viewBox = svg.viewBox.baseVal;
      const glyphPixels = [...svg.querySelectorAll('[data-testid="thunderstorm-icon"]')].map((icon) => {
        const [, x, y] = /translate\(([\d.]+), ([\d.]+)\)/.exec(icon.getAttribute("transform")!)!;
        const cx = (Number(x) / viewBox.width) * rect.width * 2;
        const cy = (Number(y) / viewBox.height) * rect.height * 2;
        const data = context.getImageData(Math.round(cx - 20), Math.round(cy - 20), 40, 40).data;
        let count = 0;
        for (let index = 0; index < data.length; index += 4) {
          if (rgb.every((value, channel) => Math.abs(data[index + channel]! - value) <= 8)) count++;
        }
        return count;
      });
      meteogram.destroy();
      return { icons, glyphPixels };
    },
    { input: thunderstormInput, options: thunderstormOptions, coreUrl: "/dist/index.js", pngUrl: "/dist/png/index.js" },
  );
  expect(result.icons.map(({ symbol }) => symbol)).toEqual(STORMS.map((storm) => storm.symbol));
  for (const { symbol, glyphs } of result.icons) {
    expect(glyphs).toEqual([symbol === "bolt" ? "lucide lucide-zap" : "lucide lucide-cloud-lightning"]);
  }
  for (const [index, count] of result.glyphPixels.entries()) {
    expect(count, `icon ${index}`).toBeGreaterThan(result.icons[index]!.symbol === "bolt" ? 100 : 30);
  }
});
