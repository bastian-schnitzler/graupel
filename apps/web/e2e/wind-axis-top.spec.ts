// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Wind axis up to the top edge of its area (REQ-950, from the library: REQ-949) in every device class: the maximum of
 * the wind axis lies at the top edge of the wind area, chosen so that the gusts stay below the wind arrows, and the
 * dashed guide line at half the maximum (REQ-653) lies exactly in the middle of the area. Checked in the chart on the
 * page, the full-screen view and the SVG the picture export rasterises (recorded from `XMLSerializer`), with a fixed
 * clock and gusts up to 70 km/h every afternoon (so every day of the strip reaches the same maximum).
 */
import { expect, test, type Locator, type Page, ownDevice } from "./fixtures.ts";
import { fakeForecast } from "./openMeteo.ts";

const APP = "http://localhost:4175/";
const HOUR_MS = 3_600_000;
/** Fixed time: Tuesday, 8 December 2026, 11:00 UTC. */
const FIXED_NOW = Date.UTC(2026, 11, 8, 11);
const COPY = "Copy the meteogram as a picture";
const FULLSCREEN = "Show the meteogram full screen";

/** Hour of the day (UTC) as a wave peaking at 15:00. */
const afternoon = (time: number) => Math.sin(((time / HOUR_MS - 9) / 24) * 2 * Math.PI);
/** Wind of these tests: 15 to 35 km/h, gusts 20 to 70 km/h, strongest at 15:00 UTC every day. */
function windAt(variable: string, time: number): number | undefined {
  if (variable.includes("gust")) return Math.round((45 + 25 * afternoon(time)) * 10) / 10;
  if (variable.includes("wind_speed")) return Math.round((25 + 10 * afternoon(time)) * 10) / 10;
  return undefined;
}

/** What a chart shows of its wind area, in CSS pixels of the screen. */
interface WindArea {
  /** Top and bottom edge of the area. */
  top: number;
  bottom: number;
  /** Height of the guide line and its value. */
  line: number;
  value: number;
  /** Value of the axis maximum's label. */
  max: number;
  /** Highest point of the gust curve and lowest point of the arrow row. */
  gusts: number;
  arrows: number;
  /** Number of gust paths and arrows drawn. */
  gustPaths: number;
  arrowCount: number;
}

/** Measures the wind area of the chart inside `root` (page, full-screen view, or a picture's SVG put into the page). */
function measureWind(root: Element): WindArea {
  // The wind area may be drawn in more than one layer (plot, labels): the guide line's is the plot's.
  const line = root.querySelector<SVGLineElement>('[data-area-id="wind"] [data-testid="wind-mid-line"]')!;
  const area = line.closest('[data-area-id="wind"]')!;
  // The area's clip rectangle is its extent: the guide line is clipped to it.
  const clipId = /url\(#(.+)\)/.exec(line.getAttribute("clip-path") ?? "")![1];
  const rect = [...area.querySelectorAll("clipPath")].find((clip) => clip.id === clipId)!.querySelector("rect")!;
  // Line and clip rectangle share the user space; to the screen with the line's matrix (scale and shift only).
  const matrix = line.getScreenCTM()!;
  const toScreen = (y: number) => matrix.d * y + matrix.f;
  const rectTop = Number(rect.getAttribute("y"));
  const rectHeight = Number(rect.getAttribute("height"));
  const gusts = [...root.querySelectorAll('[data-area-id="wind"] [data-testid="wind-gusts-path"]')].map(
    (path) => path.getBoundingClientRect().top,
  );
  const arrows = [...root.querySelectorAll('[data-area-id="wind"] [data-testid="wind-icon-glyph"] circle')].map(
    (circle) => circle.getBoundingClientRect().bottom,
  );
  // The axis maximum: the largest value label of the area (one or two lines, value and unit), the guide line's apart.
  const text = (element: Element) => {
    const spans = [...element.querySelectorAll("tspan")];
    const lines = spans.length > 0 ? spans.map((span) => span.textContent ?? "") : [element.textContent ?? ""];
    return lines.map((part) => part.trim()).join(" ");
  };
  const values = [...root.querySelectorAll('[data-area-id="wind"] text:not([data-halo])')]
    .filter((element) => element.getAttribute("data-testid") !== "axis-mid")
    .map(text)
    // Compact labels (phone, REQ-696) leave the unit out.
    .filter((label) => /^\d+( km\/h)?$/.test(label))
    .map((label) => parseFloat(label));
  return {
    top: toScreen(rectTop),
    bottom: toScreen(rectTop + rectHeight),
    line: toScreen(Number(line.getAttribute("y1"))),
    value: Number(line.getAttribute("data-value")),
    max: Math.max(...values),
    gusts: Math.min(...gusts),
    arrows: Math.max(...arrows),
    gustPaths: gusts.length,
    arrowCount: arrows.length,
  };
}

/**
 * Expects the guide line in the middle of the wind area (±1 px), at half the axis maximum, and the highest point of the
 * gust curve below the arrow row (REQ-950).
 */
function expectWindArea(area: WindArea, where: string) {
  expect(area.gustPaths, where).toBeGreaterThan(0);
  expect(area.arrowCount, where).toBeGreaterThan(0);
  expect(area.bottom - area.top, where).toBeGreaterThan(20);
  expect(Math.abs(area.line - (area.top + area.bottom) / 2), where).toBeLessThanOrEqual(1);
  // The maximum belongs to the top edge: the line at half of it lies in the middle.
  expect(area.value * 2, where).toBe(area.max);
  expect(area.gusts, where).toBeGreaterThanOrEqual(area.arrows);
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
    fakeForecast(route, { now: FIXED_NOW, at: windAt }),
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

/** The chart on the page (its layers lie in one scroll container). */
const embedded = (page: Page) => page.getByTestId("meteogram-scroll");
const fullscreen = (page: Page) => page.getByRole("dialog", { name: "Meteogram (full screen)" });
/** The chart of the full-screen view. */
const bigChart = (page: Page) => fullscreen(page).getByTestId("meteogram-fullscreen");
const bigSvg = (page: Page) => fullscreen(page).locator('svg.meteogram-svg-integrated[data-render-mode="fullscreen"]');

async function open(page: Page) {
  await page.goto(APP);
  await expect(embedded(page).locator("svg.meteogram-svg-integrated")).toBeVisible();
  await expect(embedded(page).getByTestId("wind-mid-line")).toBeAttached();
}

const pictureCount = (page: Page) =>
  page.evaluate(() => (window as unknown as { __pictures: string[] }).__pictures.length);

/**
 * Copies the picture with `button` (clicked on the desktop, tapped elsewhere) and measures the wind area of its SVG,
 * put into the page for the measurement.
 */
async function copyAndMeasure(page: Page, button: Locator, tap: boolean): Promise<WindArea> {
  const before = await pictureCount(page);
  if (tap) await button.tap();
  else await button.click();
  // Drawing the picture takes a while on a loaded machine.
  await expect.poll(() => pictureCount(page), { timeout: 15_000 }).toBeGreaterThan(before);
  await page.evaluate((index) => {
    const host = document.createElement("div");
    host.id = "wind-axis-picture";
    host.style.cssText = "position: absolute; left: 0; top: 0; pointer-events: none";
    host.innerHTML = (window as unknown as { __pictures: string[] }).__pictures[index]!;
    document.body.append(host);
  }, before);
  const host = page.locator("#wind-axis-picture");
  const measured = await host.evaluate(measureWind);
  await host.evaluate((element) => element.remove());
  return measured;
}

test("wind axis to the top edge: guide line in the middle of the area, gusts below the arrows on the page and in the picture (REQ-950)", async ({
  page,
  context,
  deviceClass,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: APP });
  await open(page);
  const onPage = await embedded(page).evaluate(measureWind);
  expectWindArea(onPage, `${deviceClass}: page`);

  const copy = page.getByRole("button", { name: COPY }).filter({ visible: true }).first();
  const picture = await copyAndMeasure(page, copy, deviceClass !== "desktop");
  // The picture has a layout of its own (on the phone a taller wind area than the page's): the same rule, possibly
  // another step.
  expectWindArea(picture, `${deviceClass}: picture`);
  await expect(page.getByText("Meteogram copied").filter({ visible: true })).toBeVisible({ timeout: 15_000 });
});

test("wind axis to the top edge in the full-screen view and its picture (REQ-950)", async ({
  page,
  context,
  deviceClass,
}) => {
  test.skip(deviceClass === "phone", "the phone opens the full-screen view by turning it (REQ-537), no button: below");
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: APP });
  await open(page);
  const opener = page.getByRole("button", { name: FULLSCREEN }).filter({ visible: true }).first();
  if (deviceClass === "desktop") await opener.click();
  else await opener.tap();
  await expect(bigSvg(page)).toBeVisible();
  await expect(bigChart(page).getByTestId("wind-mid-line")).toBeAttached();
  const big = await bigChart(page).evaluate(measureWind);
  expectWindArea(big, `${deviceClass}: full screen`);

  // Only the desktop's view has a copy button of its own; the tablet copies from the footer row, behind the view
  // (the picture of the page above).
  if (deviceClass === "desktop") {
    const picture = await copyAndMeasure(page, fullscreen(page).getByRole("button", { name: COPY }), false);
    expectWindArea(picture, `${deviceClass}: picture of the full-screen view`);
  }
});

test.describe("phone turned to landscape", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  ownDevice();

  const PHONE_LANDSCAPE = "(orientation: landscape) and (pointer: coarse) and (max-height: 500px)";

  test("the full-screen view of the phone has the wind axis to the top edge (REQ-950)", async ({ page }) => {
    await open(page);
    await page.setViewportSize({ width: 844, height: 390 });
    // The page sees the new orientation (as in meteogram-axes.spec.ts).
    await expect
      .poll(() =>
        page.evaluate(
          (query) =>
            new Promise<boolean>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve(matchMedia(query).matches))),
            ),
          PHONE_LANDSCAPE,
        ),
      )
      .toBe(true);
    await expect(bigSvg(page)).toBeVisible();
    await expect(bigChart(page).getByTestId("wind-mid-line")).toBeAttached();
    expectWindArea(await bigChart(page).evaluate(measureWind), "phone: full screen");
  });
});
