// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was
// not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
/**
 * Line joins without spikes in Chromium (REQ-916): the meteogram with the zigzag values of Brussels
 * (KNMI HARMONIE, 9.2 / 7.1 / 8.3 / 9.6 / 5.8 °C), light and dark. No corner of a line reaches beyond its stroke width:
 * the chart draws exactly as with every path joined round (a round join is the stroke width around the bend). Before
 * REQ-916 some 16 700 pixels (at twice the size) differed, the miter tips. The package keeps no reference pictures
 * (no image files, REQ-097); the SVG snapshots of the unit tests pin the drawing.
 */
import { expect, test, type Page } from "@playwright/test";
import { meteogramToSvgString } from "../src/render/meteogram";
import { createMeteogramScene } from "../src/render/scene";
import { zigzagInput, zigzagOptions } from "../test/fixtures/zigzag";

const THEMES = ["light", "dark"] as const;

function chart(theme: (typeof THEMES)[number]) {
  const options = { ...zigzagOptions, theme };
  const markup = meteogramToSvgString(zigzagInput, options);
  const height = Number(/viewBox="0 0 1000 ([\d.]+)"/.exec(markup)![1]);
  return { markup, height, background: createMeteogramScene(zigzagInput, options).theme.background };
}

/**
 * Pixels (at twice the viewBox size) where the chart differs from the same chart with every path joined round.
 * Both are rasterised as images, as the PNG export does.
 */
async function pixelsBeyondRoundJoins(page: Page, theme: (typeof THEMES)[number]) {
  const { markup, height, background } = chart(theme);
  return page.evaluate(
    async ({ markup, height, background }) => {
      const width = 2000;
      const pixelHeight = Math.round(height * 2);
      const sized = markup.replace(/^<svg /, `<svg width="${width}" height="${pixelHeight}" `);
      const round = sized.replace(/^(<svg[^>]*>)/, "$1<style>path { stroke-linejoin: round }</style>");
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
      const [drawn, joined] = [await pixels(sized), await pixels(round)];
      let differing = 0;
      for (let index = 0; index < drawn.length; index += 4) {
        const delta = Math.max(
          Math.abs(drawn[index]! - joined[index]!),
          Math.abs(drawn[index + 1]! - joined[index + 1]!),
          Math.abs(drawn[index + 2]! - joined[index + 2]!),
        );
        if (delta > 0) differing++;
      }
      return differing;
    },
    { markup, height, background },
  );
}

test("the PNG export keeps the line join of every line (REQ-916)", async ({ page }) => {
  // The demo page serves the built package; its export inlines the computed styles of the chart.
  await page.goto("http://localhost:4173/demo/");
  const joins = await page.evaluate(
    async ({ input, options, coreUrl, pngUrl }) => {
      const core = await import(coreUrl);
      const png = await import(pngUrl);
      const host = document.body.appendChild(document.createElement("div"));
      host.style.width = "1000px";
      const meteogram = core.createMeteogram(host, input, options);
      const svg = host.querySelector("svg")! as SVGSVGElement;
      const clone = png.buildExportSvg(svg, 2000, 1000, null) as SVGSVGElement;
      const lines = [...clone.querySelectorAll('g.panel path[fill="none"]')].filter(
        (path) => (path.getAttribute("stroke") ?? "none") !== "none",
      ) as SVGPathElement[];
      const result = lines.map((path) => path.style.getPropertyValue("stroke-linejoin"));
      meteogram.destroy();
      return result;
    },
    { input: zigzagInput, options: zigzagOptions, coreUrl: "/dist/index.js", pngUrl: "/dist/png/index.js" },
  );
  expect(joins.length).toBeGreaterThan(10);
  expect(new Set(joins)).toEqual(new Set(["round"]));
});

for (const theme of THEMES) {
  test.describe(`zigzag values, ${theme} theme (REQ-916)`, () => {
    test.beforeEach(async ({ page }) => {
      const { markup, height, background } = chart(theme);
      await page.setViewportSize({ width: 1000, height: Math.ceil(height) });
      await page.setContent(
        `<!doctype html><html><body style="margin:0;background:${background}">` +
          `<div id="chart" style="width:1000px;height:${height}px">${markup}</div></body></html>`,
      );
      await page.locator("svg.meteogram-svg-integrated").evaluate((svg: SVGSVGElement) => {
        svg.style.width = "100%";
        svg.style.height = "100%";
        svg.style.display = "block";
      });
    });

    test("no corner of a line reaches beyond its stroke width", async ({ page }) => {
      await expect(page.locator("#chart svg.meteogram-svg-integrated")).toBeVisible();
      expect(await pixelsBeyondRoundJoins(page, theme)).toBe(0);
    });
  });
}
