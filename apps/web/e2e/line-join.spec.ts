// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Dashed lines without spikes (REQ-915) in every device class: the felt temperature zigzagging from hour to hour as in
 * Brussels on the evening of 17.11.2026 with KNMI HARMONIE (9.2 / 7.1 / 8.3 / 9.6 / 5.8 °C) showed two spikes at its
 * sharp bends, the miter join SVG uses without `stroke-linejoin`. @graupel/meteogram joins every line path round since
 * REQ-916. Here, with the same values at the same hours (fixed clock): no line of the temperature panel with a bend
 * joins with miter, on the page and in the full-screen view, and the chart draws exactly as with every path forced to
 * a round join (so no corner reaches beyond the stroke width); the SVG the picture export rasterises keeps the join.
 * Reference picture of the temperature panel on the desktop.
 */
import { expect, test, type Locator, type Page } from "./fixtures.ts";
import { fakeForecast } from "./openMeteo.ts";

const APP = "http://localhost:4175/";
const HOUR_MS = 3_600_000;
/** Fixed time: Tuesday, 17 November 2026, 12:00 UTC. */
const FIXED_NOW = Date.UTC(2026, 10, 17, 12);
/** 17.11.2026 17:00 UTC (18:00 in Brussels): the first of the reported hours. */
const ZIGZAG_FROM = Date.UTC(2026, 10, 17, 17);
/** The felt temperature of the report, hour by hour (REQ-915). */
const ZIGZAG = [9.2, 7.1, 8.3, 9.6, 5.8];
const COPY = "Copy the meteogram as a picture";
const FULLSCREEN = "Show the meteogram full screen";

const round1 = (value: number) => Math.round(value * 10) / 10;
/** Temperature of these tests by the hour (UTC): 6 to 12 °C, warmest in the afternoon. */
const temperatureAt = (time: number) => round1(9 + 3 * Math.sin(((time / HOUR_MS - 9) / 24) * 2 * Math.PI));
/** On 17.11.2026 (UTC) −1, +1, −1, … from hour to hour, else 0. */
const flip = (time: number) =>
  time >= Date.UTC(2026, 10, 17) && time < Date.UTC(2026, 10, 18) ? ((time / HOUR_MS) % 2 === 0 ? -1 : 1) : 0;

/**
 * Temperature and felt temperature of these tests: the felt temperature 2 K below the temperature, up and down from hour
 * to hour on 17.11., and the reported values at their hours, so its dashed line stands apart from the temperature's.
 */
function zigzag(variable: string, time: number): number | undefined {
  if (variable === "temperature_2m") return temperatureAt(time);
  if (variable !== "apparent_temperature") return undefined;
  const index = (time - ZIGZAG_FROM) / HOUR_MS;
  if (index >= 0 && index < ZIGZAG.length) return ZIGZAG[index];
  return round1(temperatureAt(time) - 2 + flip(time));
}

let errors: string[] = [];

test.use({ timezoneId: "UTC", locale: "en-GB" });

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.clock.setFixedTime(FIXED_NOW);
  // Registered after the shared fake, so it answers first.
  await page.route("https://api.open-meteo.com/v1/forecast**", (route) =>
    fakeForecast(route, { now: FIXED_NOW, at: zigzag }),
  );
  // The SVG of every exported picture.
  await page.addInitScript(() => {
    const pictures: string[] = [];
    Object.assign(window, { __pictures: pictures });
    const serialize = XMLSerializer.prototype.serializeToString;
    XMLSerializer.prototype.serializeToString = function (this: XMLSerializer, node: Node) {
      const markup = serialize.call(this, node);
      if (markup.startsWith("<svg")) pictures.push(markup);
      return markup;
    };
  });
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

const embedded = (page: Page) => page.getByTestId("meteogram-scroll").locator("svg.meteogram-svg-integrated");
const temperaturePanel = (svg: Locator) => svg.locator(".panel-temperature");

async function open(page: Page) {
  await page.goto(APP);
  await expect(embedded(page)).toBeVisible();
  await expect(embedded(page).getByTestId("apparent-temperature-path").first()).toBeAttached();
}

/**
 * The lines of the temperature panel in `svg` that have a bend (more than two points): their test id, dash pattern and
 * line join as drawn (computed style).
 */
function bentLines(svg: Locator) {
  return svg.evaluate((root: SVGSVGElement) =>
    [...root.querySelectorAll<SVGPathElement>(".panel-temperature path")]
      .filter((path) => {
        const style = getComputedStyle(path);
        return style.fill === "none" && style.stroke !== "none";
      })
      .filter((path) => ((path.getAttribute("d") ?? "").match(/-?\d+(?:\.\d+)?/g) ?? []).length > 4)
      .map((path) => ({
        id: path.getAttribute("data-testid"),
        dashed: !!path.getAttribute("stroke-dasharray"),
        join: getComputedStyle(path).strokeLinejoin,
      })),
  );
}

/** Expects the felt temperature dashed and every bent line of the temperature panel joined round or bevelled. */
async function expectNoMiter(svg: Locator) {
  const lines = await bentLines(svg);
  const felt = lines.filter((line) => line.id === "apparent-temperature-path");
  expect(felt.length).toBeGreaterThan(0);
  for (const line of felt) expect(line.dashed).toBe(true);
  expect(lines.filter((line) => !["round", "bevel"].includes(line.join))).toEqual([]);
}

/**
 * Hides the info buttons of the model headers, which the page lays over the chart and places again after a change of
 * the page's styles (they would stand elsewhere in the second picture).
 */
const HIDE_OVERLAYS = '[data-testid="model-header-info-button"] { visibility: hidden !important }';

/**
 * Pixels where the temperature panel differs from the same panel with every path forced to a round join: none, as no
 * corner reaches beyond its stroke width (a round join is the stroke width around the bend).
 */
async function expectAsRoundJoins(page: Page, svg: Locator) {
  const panel = temperaturePanel(svg);
  const overlays = await page.addStyleTag({ content: HIDE_OVERLAYS });
  const drawn = await panel.screenshot({ animations: "disabled" });
  const style = await page.addStyleTag({ content: ".panel-temperature path { stroke-linejoin: round !important }" });
  const round = await panel.screenshot({ animations: "disabled" });
  await style.evaluate((element) => (element as HTMLStyleElement).remove());
  await overlays.evaluate((element) => (element as HTMLStyleElement).remove());
  if (!drawn.equals(round)) {
    // For the report: both pictures beside the test's results.
    await test.info().attach("drawn", { body: drawn, contentType: "image/png" });
    await test.info().attach("round", { body: round, contentType: "image/png" });
  }
  expect(drawn.equals(round)).toBe(true);
}

test("the felt temperature's zigzag joins round in the chart, without spikes (REQ-915)", async ({
  page,
  deviceClass,
}) => {
  await open(page);
  const svg = embedded(page);
  await expectNoMiter(svg);
  await expectAsRoundJoins(page, svg);
  if (deviceClass === "desktop") {
    await page.addStyleTag({ content: HIDE_OVERLAYS });
    await expect(temperaturePanel(svg)).toHaveScreenshot("feels-like-zigzag-desktop.png", { animations: "disabled" });
  }
});

test("the full-screen view joins the zigzag round as well (REQ-915)", async ({ page, deviceClass }) => {
  test.skip(deviceClass === "phone", "the phone opens the full-screen view by turning it (REQ-537), no button");
  await open(page);
  const opener = page.getByRole("button", { name: FULLSCREEN }).filter({ visible: true }).first();
  if (deviceClass === "desktop") await opener.click();
  else await opener.tap();
  const dialog = page.getByRole("dialog", { name: "Meteogram (full screen)" });
  const big = dialog.locator('svg.meteogram-svg-integrated[data-render-mode="fullscreen"]');
  await expect(big).toBeVisible();
  await expectNoMiter(big);
  await expectAsRoundJoins(page, big);
});

test("the copied picture keeps the line join of every bent line (REQ-915)", async ({
  page,
  context,
  deviceClass,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: APP });
  await open(page);
  const copy = page.getByRole("button", { name: COPY }).filter({ visible: true }).first();
  if (deviceClass === "desktop") await copy.click();
  else await copy.tap();
  // Drawing the picture takes a while on a loaded machine.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __pictures: string[] }).__pictures.length), {
      timeout: 15_000,
    })
    .toBeGreaterThan(0);
  const joins = await page.evaluate(() => {
    const markup = (window as unknown as { __pictures: string[] }).__pictures.at(-1)!;
    const picture = new DOMParser().parseFromString(markup, "image/svg+xml");
    return [...picture.querySelectorAll<SVGPathElement>(".panel-temperature path")]
      .filter((path) => path.getAttribute("fill") === "none" && (path.getAttribute("stroke") ?? "none") !== "none")
      .filter((path) => ((path.getAttribute("d") ?? "").match(/-?\d+(?:\.\d+)?/g) ?? []).length > 4)
      .map((path) => ({
        id: path.getAttribute("data-testid"),
        join: path.style.getPropertyValue("stroke-linejoin") || path.getAttribute("stroke-linejoin"),
      }));
  });
  expect(joins.filter((line) => line.id === "apparent-temperature-path").length).toBeGreaterThan(0);
  expect(joins.filter((line) => !["round", "bevel"].includes(line.join ?? ""))).toEqual([]);
  await expect(page.getByText("Meteogram copied").filter({ visible: true })).toBeVisible({ timeout: 15_000 });
});
