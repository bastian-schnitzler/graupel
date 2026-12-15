// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * One rounding for every control (REQ-953): the search field and the buttons of the place row set it, `--radius-sm`
 * (4 px). Search field, map button, favourites split button, menu button (on the phone; the header bar's buttons
 * elsewhere), the settings' select fields, the phone's box "Loading forecast…" at the first load and over the days at a
 * reload, the strip of days with its first and last selected day, "Try again" and the history slider have it at all
 * four corners, left as right, in every device class. Larger surfaces keep `--radius-md` (8 px): on the desktop the day
 * slider's card and the model chain's card; the box "No forecast available." in the slider's card meets the label
 * "Horizon" without room, so its left side stays square and its right side follows the card. A PC and a tablet show no
 * loading box since REQ-955 (loading-indicator.spec.ts). The computed radii are read from the page.
 */
import { expect, onlyIn, test, type Locator, type Page } from "./fixtures.ts";
import { headerControl } from "./headerControls.ts";
import { fakeForecast } from "./openMeteo.ts";
import { Finger } from "./touch.ts";

const APP = "http://localhost:4175/";
/** Fixed time: Wednesday, 28 October 2026, 11:00 UTC. */
const FIXED_NOW = Date.UTC(2026, 9, 28, 11);
/** Earlier fetches of the history slider: Sunday 25 and Monday 26 October 2026. */
const EARLIER = [Date.UTC(2026, 9, 25, 9), Date.UTC(2026, 9, 26, 17)];
/** `--radius-sm` and `--radius-md` in CSS px. */
const SM = 4;
const MD = 8;
const ROUND = [SM, SM, SM, SM];
const CARD = [MD, MD, MD, MD];
/** In the desktop's card, right of the label "Horizon": square on the left, the card's radius on the right. */
const IN_CARD = [0, MD, MD, 0];

test.use({ locale: "en-GB", timezoneId: "UTC" });

let errors: string[] = [];
/** How Open-Meteo answers forecasts: at once, held until `release()`, or overloaded (429). */
let mode: "answer" | "hold" | "fail" = "answer";
let hold: Promise<void> = Promise.resolve();
let release: () => void = () => {};
/** The time the fake Open-Meteo answers from: the page's clock. */
let now = FIXED_NOW;

/** Lets the forecast answers from now on wait until `release()`. */
function holdAnswers() {
  mode = "hold";
  hold = new Promise((resolve) => (release = resolve));
}

test.beforeEach(async ({ page }) => {
  errors = [];
  mode = "answer";
  now = FIXED_NOW;
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.setFixedTime(FIXED_NOW);
  await page.route("https://api.open-meteo.com/v1/forecast**", async (route) => {
    if (mode === "fail") {
      return route.fulfill({ status: 429, json: { error: true, reason: "Too many concurrent requests" } });
    }
    if (mode === "hold") await hold;
    return fakeForecast(route, { now });
  });
});

test.afterEach(() => {
  release();
  expect(errors).toEqual([]);
});

/** Computed radii of the corners, top left, top right, bottom right, bottom left (CSS px). */
function corners(locator: Locator, pseudo: string | null = null): Promise<number[]> {
  return locator.evaluate((element, pseudo) => {
    const style = getComputedStyle(element, pseudo);
    return [
      style.borderTopLeftRadius,
      style.borderTopRightRadius,
      style.borderBottomRightRadius,
      style.borderBottomLeftRadius,
    ].map((value) => parseFloat(value));
  }, pseudo);
}

/** Every visible element of `locator` with its corners, named by its text or label. */
function allCorners(locator: Locator): Promise<{ name: string; corners: number[] }[]> {
  return locator.evaluateAll((elements) =>
    elements
      .filter((element) => (element as HTMLElement).offsetParent !== null)
      .map((element) => {
        const style = getComputedStyle(element);
        return {
          name: element.getAttribute("aria-label") ?? element.textContent?.trim() ?? element.className,
          corners: [
            style.borderTopLeftRadius,
            style.borderTopRightRadius,
            style.borderBottomRightRadius,
            style.borderBottomLeftRadius,
          ].map((value) => parseFloat(value)),
        };
      }),
  );
}

const place = (page: Page) => page.locator('[data-region="location"]');
const chart = (page: Page) => page.locator('[data-region="meteogram"] svg.meteogram-svg-integrated');
const sliderCard = (page: Page) => page.locator('[data-region="day-slider"]');

async function open(page: Page) {
  await page.goto(APP);
  await expect(chart(page)).toBeVisible();
  await expect(page.getByTestId("day-card").first()).toBeVisible();
}

test.describe("controls of the place row (REQ-953)", () => {
  test("search field, map button and the favourites' split button: 4 px at every corner", async ({ page }) => {
    await open(page);
    expect(await corners(place(page).locator(".location__field"))).toEqual(ROUND);
    expect(await corners(place(page).locator(".location__map"))).toEqual(ROUND);
    // Star and arrow joined: the outer corners round, the seam between them square.
    const [main, arrow] = [place(page).locator(".split-button__main"), place(page).locator(".split-button__arrow")];
    await expect(main).toBeVisible();
    expect(await corners(main)).toEqual([SM, 0, 0, SM]);
    expect(await corners(arrow)).toEqual([0, SM, SM, 0]);
  });

  test("select fields of the settings, in every tab: 4 px", async ({ page }) => {
    await open(page);
    await (await headerControl(page, "button", "Settings")).click();
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await expect(dialog).toBeVisible();
    const tabs = dialog.getByRole("tab");
    const count = await tabs.count();
    expect(count).toBeGreaterThan(1);
    let selects = 0;
    for (let index = 0; index < count; index++) {
      await tabs.nth(index).click();
      const found = await allCorners(dialog.locator("select"));
      for (const select of found) expect(select.corners, select.name).toEqual(ROUND);
      selects += found.length;
    }
    expect(selects).toBeGreaterThanOrEqual(2);
  });
});

test.describe("the phone's menu (REQ-953)", () => {
  onlyIn("phone", "the menu button stands in the phone's place row; desktop and tablets have the header bar instead");

  test("menu button and the items of its panel: 4 px; the panel 8 px", async ({ page }) => {
    await open(page);
    const button = page.getByTestId("phone-menu").getByRole("button", { name: "Menu" });
    expect(await corners(button)).toEqual(ROUND);
    await button.click();
    const panel = page.getByTestId("phone-menu-panel");
    await expect(panel).toBeVisible();
    expect(await corners(panel)).toEqual(CARD);
    const items = await allCorners(panel.locator(".phone-menu__item, select"));
    expect(items.length).toBeGreaterThan(2);
    for (const item of items) expect(item.corners, item.name).toEqual(ROUND);
  });
});

test.describe("the header bar (REQ-953)", () => {
  onlyIn(["desktop", "tablet"], "the header bar with its buttons is the desktop's and the tablet's; the phone has the menu");

  test("language field and buttons: 4 px", async ({ page }) => {
    await open(page);
    const header = page.locator('[data-region="header"]');
    const controls = await allCorners(header.locator("button, select"));
    expect(controls.length).toBeGreaterThan(2);
    for (const control of controls) expect(control.corners, control.name).toEqual(ROUND);
  });
});

test.describe("day slider (REQ-953)", () => {
  // REQ-955: only the phone keeps the box (REQ-737); a PC and a tablet show neither the slider nor a box ("Horizon"),
  // "Loading forecast…" stands in the place row without a frame.
  test('the box "Loading forecast…" at the first load: on a phone only (REQ-955)', async ({ page, deviceClass }) => {
    holdAnswers();
    await page.goto(APP);
    const box = page.getByTestId("day-slider-empty");
    if (deviceClass === "phone") {
      await expect(box).toHaveText("Loading forecast…");
      // Free on the page, without the card: round like the place row's controls above it.
      await expect(page.getByTestId("day-slider-label")).toBeHidden();
      expect(await corners(box)).toEqual(ROUND);
    } else {
      await expect(page.getByTestId("header-status-slot").getByTestId("forecast-loading")).toHaveText("Loading forecast…");
      await expect(sliderCard(page)).toHaveCount(0);
      await expect(box).toHaveCount(0);
      await expect(page.getByTestId("day-slider-label")).toHaveCount(0);
    }
    release();
    await expect(chart(page)).toBeVisible();
    if (deviceClass === "desktop") {
      // Once loaded, the slider's card keeps its radius.
      expect(await corners(sliderCard(page))).toEqual(CARD);
    }
  });

  test("the strip of days and its first and last selected day", async ({ page, deviceClass }) => {
    await open(page);
    const track = page.getByTestId("day-slider-track");
    const first = track.locator(".day-card--first");
    const last = track.locator(".day-card--last");
    await expect(first).toHaveCount(1);
    await expect(last).toHaveCount(1);
    if (deviceClass === "desktop") {
      // The day cards fill the slider's card; the frame over the selected days is round like a control.
      expect(await corners(sliderCard(page))).toEqual(CARD);
      expect(await corners(track.locator(".day-slider__marker"))).toEqual(ROUND);
      expect(await corners(page.getByTestId("day-card").last())).toEqual(IN_CARD);
    } else {
      // The strip and the filled selection round like the place row's controls, left as right.
      expect(await corners(track, "::before")).toEqual(ROUND);
      const [start, end] = [await corners(first), await corners(last)];
      expect([start[0], start[3]]).toEqual([SM, SM]);
      expect([end[1], end[2]]).toEqual([SM, SM]);
      if (!(await first.evaluate((element) => element.classList.contains("day-card--last")))) {
        expect([start[1], start[2]]).toEqual([0, 0]);
        expect([end[0], end[3]]).toEqual([0, 0]);
      }
    }
  });

  // REQ-955: the box over the days at a reload is the phone's (REQ-737); a PC and a tablet show the place row's display.
  test("the box over the days while the forecast loads anew: on a phone only (REQ-955)", async ({ page, deviceClass }) => {
    await open(page);
    const box = page.getByTestId("day-slider-loading");
    await expect(box).toBeHidden();
    holdAnswers();
    if (deviceClass !== "desktop") {
      // Pull to refresh on phones and tablets (REQ-638): the chart pulled down past the threshold.
      const area = (await page.getByTestId("meteogram-scroll").boundingBox())!;
      const [x, y] = [Math.round(area.x + area.width * 0.4), Math.round(area.y + area.height * 0.3)];
      const finger = await Finger.down(page, x, y);
      await finger.move(0, 40, 8);
      await finger.move(0, 60, 8);
      await finger.up();
    } else {
      // The desktop's refresh button (REQ-637).
      await page.getByTestId("meteogram-refresh").click();
    }
    await expect(page.getByTestId("forecast-loading")).toHaveText("Loading forecast…");
    if (deviceClass === "phone") {
      await expect(box).toHaveAttribute("data-loading", "");
      await expect(box).toBeVisible();
      expect(await corners(box)).toEqual(ROUND);
    } else {
      await expect(page.getByTestId("header-status-slot").getByTestId("forecast-loading")).toBeVisible();
      await expect(box).toHaveCount(0);
    }
    release();
    await expect(box).toBeHidden();
    await expect(page.getByTestId("forecast-loading")).toHaveCount(0);
  });
});

test.describe("without a forecast (REQ-953)", () => {
  test('"Try again" 4 px; the box "No forecast available." as at the first load', async ({ page, deviceClass }) => {
    mode = "fail";
    await page.goto(APP);
    const retry = page.getByTestId("forecast-error").getByRole("button", { name: "Try again" });
    await expect(retry).toBeVisible();
    expect(await corners(retry)).toEqual(ROUND);
    const box = page.getByTestId("day-slider-empty");
    await expect(box).toHaveText("No forecast available.");
    expect(await corners(box)).toEqual(deviceClass === "desktop" ? IN_CARD : ROUND);
  });
});

test.describe("model chain card (REQ-953)", () => {
  onlyIn("desktop", "the chain as a card with the label beside it is the desktop's; phones and tablets show its cards alone");

  test("the chain's card keeps 8 px", async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem("graupel.showWeatherChain", "true"));
    await open(page);
    const row = page.locator('[data-region="model-chain"] .model-chain-row').first();
    await expect(row).toBeVisible();
    expect(await corners(row)).toEqual(CARD);
    expect(await corners(sliderCard(page))).toEqual(CARD);
  });
});

test.describe("history slider (REQ-953)", () => {
  onlyIn("phone", "the history slider exists only on the phone (REQ-685)");

  test("its strip and its days: 4 px", async ({ page }) => {
    // The installed app (its display mode matches) with the setting on, as in history-slider.spec.ts.
    await page.addInitScript(() => {
      window.localStorage.setItem("graupel.historySlider", "true");
      const original = window.matchMedia.bind(window);
      window.matchMedia = (query: string) =>
        query === "(display-mode: standalone)"
          ? ({ ...original(query), media: query, matches: true, addEventListener() {}, removeEventListener() {} } as MediaQueryList)
          : original(query);
    });
    // Earlier fetches: the page loaded at earlier times, then now.
    for (const [index, time] of [...EARLIER, FIXED_NOW].entries()) {
      now = time;
      await page.clock.setFixedTime(time);
      if (index === 0) await page.goto(APP);
      else await page.reload();
      await expect(chart(page)).toBeVisible();
    }
    const slider = page.getByTestId("history-slider");
    await expect(slider).toBeVisible();
    expect(await corners(slider.locator(".history-slider__track"), "::before")).toEqual(ROUND);
    const days = await allCorners(page.getByTestId("history-slider-day"));
    expect(days).toHaveLength(3);
    for (const day of days) expect(day.corners, day.name).toEqual(ROUND);
  });
});
