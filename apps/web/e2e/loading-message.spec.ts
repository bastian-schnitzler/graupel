// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Loading message: "Loading forecast…" stands once on the page with a turning refresh symbol before it. On a phone
 * (REQ-737) in the day slider's box; the meteogram below has no second message. On a PC (REQ-955) in the middle of the
 * place row, without frame, and day slider and meteogram wait for the first load's end; a reload from the desktop's
 * refresh button (REQ-637) shows the same display there, without a box over the days, so nothing moves. With
 * `prefers-reduced-motion` the symbol stands still. The pull to refresh on a phone shows the day slider's box:
 * meteogram-pull-refresh.spec.ts; the other events and classes: loading-indicator.spec.ts.
 */
import { expect, test, type Page, ownDevice } from "./fixtures.ts";
import { fakeForecast } from "./openMeteo.ts";

const APP = "http://localhost:4175/";
/** Fixed time: Wednesday, 28 October 2026, 11:00 UTC. */
const FIXED_NOW = Date.UTC(2026, 9, 28, 11);
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 };

test.use({ timezoneId: "UTC" });

let errors: string[] = [];
/** While set, forecast answers wait for it. */
let hold: Promise<void> | null = null;
let release: () => void = () => {};

/** Lets Open-Meteo's answers wait until `release()`. */
function holdAnswers() {
  hold = new Promise((resolve) => (release = resolve));
}

test.beforeEach(async ({ page }) => {
  errors = [];
  hold = null;
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.clock.setFixedTime(FIXED_NOW);
  await page.route("https://api.open-meteo.com/v1/forecast**", async (route) => {
    if (hold) await hold;
    return fakeForecast(route, { now: FIXED_NOW });
  });
});

test.afterEach(() => {
  release();
  expect(errors).toEqual([]);
});

const message = (page: Page) => page.getByTestId("forecast-loading");
/** The symbol: the day slider's on a phone (REQ-737), the place row's on a PC (REQ-955). */
const icon = (page: Page) => message(page).locator(".day-slider__loading-icon, .meteogram__status-icon");
const chart = (page: Page) => page.locator('[data-region="meteogram"] svg.meteogram-svg-integrated');

/** Where the message stands and how its symbol turns, per device. */
const PLACE = {
  phone: { region: '[data-region="day-slider"]', turn: "day-slider-loading-turn", picture: '[data-region="day-slider"]' },
  desktop: { region: '[data-region="location"]', turn: "meteogram-status-turn", picture: ".app__top" },
} as const;

/** How the symbol moves: the animation and transform of its group that turns (REQ-860). */
const motion = (page: Page) =>
  icon(page).locator(".icon__turn").evaluate((element) => {
    const style = getComputedStyle(element);
    return { animation: style.animationName, transform: style.transform };
  });

/** The one message in `region`, the symbol right before the text on its line, none in the meteogram. */
async function expectOneMessage(page: Page, region: string) {
  await expect(page.getByText("Loading forecast…")).toHaveCount(1);
  await expect(message(page)).toHaveText("Loading forecast…");
  await expect(page.locator(region).getByTestId("forecast-loading")).toHaveCount(1);
  await expect(page.locator('[data-region="meteogram"]').getByText("Loading forecast…")).toHaveCount(0);
  await expect(icon(page)).toBeVisible();
  const symbol = (await icon(page).boundingBox())!;
  const text = await message(page).evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element.lastChild!);
    const box = range.getBoundingClientRect();
    return { x: box.x, y: box.y, height: box.height };
  });
  expect(symbol.x + symbol.width).toBeLessThanOrEqual(text.x);
  expect(Math.abs(symbol.y + symbol.height / 2 - (text.y + text.height / 2))).toBeLessThan(2);
}

for (const [device, use] of [
  ["desktop", { viewport: { width: 1280, height: 900 } }],
  ["phone", PHONE],
] as const) {
  test.describe(device, () => {
    test.use(use);
    ownDevice();
    const { region, turn, picture } = PLACE[device];

    test("REQ-955: the first load's message stands once, with a turning symbol (phone: the top box, PC: the place row)", async ({
      page,
    }) => {
      holdAnswers();
      await page.goto(APP);
      await expectOneMessage(page, region);
      if (device === "phone") {
        await expect(page.getByTestId("day-slider-empty")).toBeVisible();
      } else {
        // REQ-955: no day slider (nor its "Horizon" box) and no meteogram until the first load has ended.
        await expect(page.locator('[data-region="day-slider"]')).toHaveCount(0);
        await expect(page.locator('[data-region="meteogram"]')).toHaveCount(0);
      }
      await page.waitForTimeout(600);
      await expectOneMessage(page, region);
      expect((await motion(page)).animation).toBe(turn);
      // Animations stand still in the picture.
      await expect(page.locator(picture)).toHaveScreenshot(`loading-first-${device}.png`, {
        maxDiffPixelRatio: 0.01,
      });
      release();
      await expect(chart(page)).toBeVisible();
      await expect(message(page)).toHaveCount(0);
      await expect(page.getByText("Loading forecast…")).toHaveCount(0);
    });

    test("with prefers-reduced-motion the symbol stands still", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      holdAnswers();
      await page.goto(APP);
      await expectOneMessage(page, region);
      expect(await motion(page)).toEqual({ animation: "none", transform: "none" });
      // Still after a while.
      await page.waitForTimeout(300);
      expect(await motion(page)).toEqual({ animation: "none", transform: "none" });
    });
  });
}

test.describe("desktop reload", () => {
  test.use({ viewport: { width: 1280, height: 900 } });
  ownDevice();

  test("REQ-955: the refresh button's reload shows the display in the place row, no box over the days; nothing moves (REQ-637)", async ({
    page,
  }) => {
    await page.goto(APP);
    await expect(chart(page)).toBeVisible();
    const slider = (await page.locator('[data-region="day-slider"]').boundingBox())!;
    const top = (await page.locator(".app__top").boundingBox())!;
    const chartTop = (await page.getByTestId("meteogram-scroll").boundingBox())!.y;

    holdAnswers();
    await page.getByRole("button", { name: "Reload the forecast" }).click();
    // At once (the first event, REQ-955), in the place row.
    await expectOneMessage(page, PLACE.desktop.region);
    await expect(page.getByTestId("day-slider-loading")).toHaveCount(0);
    expect((await motion(page)).animation).toBe(PLACE.desktop.turn);
    // Slider, place row and chart keep their size and place.
    expect(await page.locator('[data-region="day-slider"]').boundingBox()).toEqual(slider);
    expect(await page.locator(".app__top").boundingBox()).toEqual(top);
    expect((await page.getByTestId("meteogram-scroll").boundingBox())!.y).toBe(chartTop);
    // Also once the load takes a while: no second message over the chart.
    await page.waitForTimeout(600);
    await expectOneMessage(page, PLACE.desktop.region);
    await expect(page.locator('[data-region="meteogram"] .meteogram__status')).toHaveCount(0);
    await expect(page.locator(".app__top")).toHaveScreenshot("loading-reload-desktop.png", {
      maxDiffPixelRatio: 0.01,
    });

    // Turned off with prefers-reduced-motion.
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await motion(page)).toEqual({ animation: "none", transform: "none" });

    release();
    await expect(message(page)).toHaveCount(0);
    expect((await page.getByTestId("meteogram-scroll").boundingBox())!.y).toBe(chartTop);
  });
});
