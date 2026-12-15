// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * At most one decimal in the meteogram's popup (REQ-971, from the library: REQ-970): in the popup of the meteogram card
 * (desktop, hover), in the full-screen view (desktop, tablet in both orientations) and in the side bar of the phone
 * turned to landscape, every value has at most one decimal, and the snow depth stands in cm.
 *
 * The fake forecast of these tests sends values with two decimals every hour, so whichever hour the pointer or finger
 * reaches has them: snowfall 0.91 cm, snow depth 0.03 m, temperature, dew point, wind, gusts, precipitation and
 * humidity with two decimals. Dew point and relative humidity are "On", so the spread (a difference of two such values)
 * is shown as well.
 */
import { expect, test, type Locator, type Page, ownDevice } from "./fixtures.ts";
import { fakeForecast } from "./openMeteo.ts";

const APP = "http://localhost:4175/";
/** Fixed time: Friday, 30 October 2026, 11:00 UTC. */
const FIXED_NOW = Date.UTC(2026, 9, 30, 11);
const FULLSCREEN = "Show the meteogram full screen";
const PORTRAIT = { width: 375, height: 812 };
const LANDSCAPE = { width: 844, height: 390 };
/** Same query as src/state/phoneLandscape.ts. */
const PHONE_LANDSCAPE = "(orientation: landscape) and (pointer: coarse) and (max-height: 500px)";

/** Values with two decimals, the same every hour (REQ-971). */
const TWO_DECIMALS: Readonly<Record<string, number>> = {
  temperature_2m: 3.47,
  apparent_temperature: 1.83,
  dew_point_2m: 1.26,
  relative_humidity_2m: 81.37,
  wind_speed_10m: 15.26,
  wind_gusts_10m: 30.48,
  precipitation: 1.23,
  rain: 0.32,
  snowfall: 0.91,
  snow_depth: 0.03,
};

test.use({ timezoneId: "UTC", locale: "en-GB" });

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.clock.setFixedTime(FIXED_NOW);
  // Registered after the shared fake, so it answers first.
  await page.route("https://api.open-meteo.com/v1/forecast**", (route) =>
    fakeForecast(route, { now: FIXED_NOW, at: (variable) => TWO_DECIMALS[variable] }),
  );
  await page.addInitScript(() => {
    localStorage.setItem("graupel.language", "en");
    localStorage.setItem("graupel.dewPoint", "on");
    localStorage.setItem("graupel.relativeHumidity", "on");
  });
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

const embedded = (page: Page) => page.getByTestId("meteogram-scroll").locator("svg.meteogram-svg-integrated");
const fullscreen = (page: Page) => page.getByRole("dialog", { name: "Meteogram (full screen)" });
const bigChart = (page: Page) =>
  fullscreen(page).locator('svg.meteogram-svg-integrated[data-render-mode="fullscreen"]');

async function open(page: Page) {
  await page.goto(APP);
  await expect(embedded(page)).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
}

/** A finger touching the chart: down, a short move as a real finger makes, up (meteogram-fullscreen.spec.ts). */
async function touch(page: Page, x: number, y: number) {
  const cdp = await page.context().newCDPSession(page);
  const point = (dx: number) => [{ x: x + dx, y, radiusX: 4, radiusY: 4, force: 1, id: 1 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(0) });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(1) });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

/** Test id and value of every row of a popup or side bar. */
const rows = (tooltip: Locator) =>
  tooltip.locator(".tooltip-row").evaluateAll((elements) =>
    elements.map((row) => ({
      id: row.getAttribute("data-testid") ?? "",
      label: row.querySelector(".label")?.textContent ?? "",
      value: row.querySelector(".val")?.textContent ?? "",
    })),
  );

/**
 * No value of `tooltip` has more than one decimal (REQ-971): the snow depth reads "3 cm", the snowfall "0.9 cm"; the
 * rows of temperature, dew point, spread, humidity, wind and precipitation are there, each with a number.
 */
async function expectOneDecimal(tooltip: Locator, where: string) {
  await expect(tooltip.getByTestId("snow-depth-row"), where).toBeVisible();
  await expect(tooltip.getByTestId("snowfall-row"), where).toBeVisible();
  const shown = await rows(tooltip);
  expect(shown.length, where).toBeGreaterThanOrEqual(10);
  for (const { label, value } of shown) {
    expect(value, `${where} ${label}`).not.toMatch(/\d[.,]\d{2}/u);
  }
  const valueOf = (id: string) => shown.find((row) => row.id === id)?.value;
  expect(valueOf("snow-depth-row"), where).toBe("3 cm");
  expect(valueOf("snowfall-row"), where).toBe("0.9 cm");
  for (const id of ["tooltip-row-dew_point", "tooltip-row-dew_point_spread", "tooltip-row-relative_humidity"]) {
    expect(valueOf(id), `${where} ${id}`).toMatch(/^-?\d+(\.\d)? (°C|%)$/u);
  }
  // Wind, gusts and precipitation came with two decimals as well.
  expect(shown.filter(({ value }) => /^\d+(\.\d)? km\/h$/u.test(value)).length, where).toBeGreaterThanOrEqual(2);
  expect(shown.some(({ value }) => /^\d+(\.\d)? mm$/u.test(value)), where).toBe(true);
}

test("the popup of the card and of the full-screen view: at most one decimal, snow depth in cm (REQ-971)", async ({
  page,
  deviceClass,
}) => {
  test.skip(deviceClass === "phone", "the phone has no popup on the card (REQ-531) and turns for its side bar: below");
  await open(page);

  if (deviceClass === "desktop") {
    // The card's popup under the mouse.
    const box = (await embedded(page).boundingBox())!;
    await page.mouse.move(box.x + box.width / 3, box.y + box.height / 4);
    const tooltip = page.getByTestId("meteogram-tooltip").filter({ visible: true });
    await expect(tooltip).toBeVisible();
    await expectOneDecimal(tooltip, "desktop: card");
  }

  const opener = page.getByRole("button", { name: FULLSCREEN }).filter({ visible: true }).first();
  if (deviceClass === "desktop") await opener.click();
  else await opener.tap();
  const big = bigChart(page);
  await expect(big).toBeVisible();
  const box = (await big.boundingBox())!;
  if (deviceClass === "desktop") await page.mouse.move(box.x + box.width / 3, box.y + box.height / 3);
  else await touch(page, box.x + box.width / 3, box.y + box.height / 3);
  const tooltip = fullscreen(page).getByTestId("meteogram-tooltip");
  await expect(tooltip).toBeVisible();
  await expectOneDecimal(tooltip, `${deviceClass}: full screen`);
});

test.describe("phone turned to landscape", () => {
  test.use({ viewport: PORTRAIT, isMobile: true, hasTouch: true });
  ownDevice();

  test("the side bar: at most one decimal, snow depth in cm (REQ-971)", async ({ page }) => {
    await open(page);
    await page.setViewportSize(LANDSCAPE);
    // The page sees the new orientation (as in meteogram-fullscreen.spec.ts).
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
    const big = bigChart(page);
    await expect(big).toBeVisible();
    const box = (await big.boundingBox())!;
    await touch(page, box.x + box.width / 4, box.y + box.height / 3);
    const tooltip = fullscreen(page).getByTestId("meteogram-tooltip");
    await expect(tooltip).toBeVisible();
    await expectOneDecimal(tooltip, "phone: side bar");
  });
});
