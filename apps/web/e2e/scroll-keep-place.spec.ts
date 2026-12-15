// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * A change of place keeps the days shown (REQ-960): where the meteogram is wider than the screen and scrolls sideways
 * (phone upright, tablet upright and turned; REQ-554, REQ-742, REQ-750), a place chosen by the search or from the
 * favourites keeps the time at the chart's left edge, while the new forecast loads (the previous one stands, REQ-955)
 * and after it arrived, also where the new place's data end earlier and the chart is narrower; it never jumps back to
 * its start in between. A new selection in the day slider still starts at its first day (REQ-583). Search and forecast
 * are intercepted, the forecast's answers held back until released. The desktop's chart does not scroll sideways.
 */
import { expect, onlyIn, test, type Page } from "./fixtures.ts";
import { fakeForecast } from "./openMeteo.ts";

const APP = "http://localhost:4175/";
/** Fixed time: Wednesday, 28 October 2026, 23:00 UTC. */
const FIXED_NOW = Date.UTC(2026, 9, 28, 23);
/** Two hours later, past midnight: a forecast loaded then starts a day later (yesterday is 28 October). */
const AFTER_MIDNIGHT = Date.UTC(2026, 9, 29, 1);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Salta as the place search has it. */
const SALTA = { name: "Salta", latitude: -24.7859, longitude: -65.41166, elevation: 1054, admin1: "Salta", country: "Argentina" };

test.use({ locale: "en-GB", timezoneId: "UTC" });

let errors: string[] = [];
/** While set, forecast answers wait for it. */
let hold: Promise<void> | null = null;
let release: () => void = () => {};
/** The page's time, from which the fake forecast's answers start. */
let now = FIXED_NOW;

/** Lets the forecast's answers wait until `release()`. */
function holdAnswers() {
  hold = new Promise((resolve) => (release = resolve));
}

test.beforeEach(async ({ page }) => {
  errors = [];
  hold = null;
  now = FIXED_NOW;
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.clock.setFixedTime(FIXED_NOW);
  await page.route("https://api.open-meteo.com/v1/forecast**", async (route) => {
    if (hold) await hold;
    return fakeForecast(route, { now });
  });
  await page.route("https://geocoding-api.open-meteo.com/**", (route) => {
    const name = new URL(route.request().url()).searchParams.get("name") ?? "";
    return route.fulfill({ json: { results: name.startsWith("Sal") ? [SALTA] : [] } });
  });
});

test.afterEach(() => {
  release();
  expect(errors).toEqual([]);
});

const location = (page: Page) => page.locator('[data-region="location"]');
const chart = (page: Page) => page.locator('[data-region="meteogram"] svg.meteogram-svg-integrated');
const scroll = (page: Page) => page.getByTestId("meteogram-scroll");

/** The time at the chart's left edge (from its drawn time range and width) and where its scroll area stands. */
const view = (page: Page) =>
  scroll(page).evaluate((element) => {
    const svg = element.querySelector("svg.meteogram-svg-integrated")!;
    const start = Date.parse(svg.getAttribute("data-visible-start-time")!);
    const end = Date.parse(svg.getAttribute("data-visible-end-time")!);
    const width = svg.getBoundingClientRect().width;
    return {
      time: start + (element.scrollLeft / width) * (end - start),
      start,
      end,
      width,
      scrollLeft: element.scrollLeft,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    };
  });

/**
 * Notes, at every frame and every scroll of the chart, where its scroll area stands and the time at its left edge, until
 * `recorded` reads them.
 */
const record = (page: Page) =>
  page.evaluate(() => {
    const seen: { scrollLeft: number; time: number }[] = [];
    const note = () => {
      const element = document.querySelector<HTMLElement>('[data-testid="meteogram-scroll"]');
      const svg = element?.querySelector("svg.meteogram-svg-integrated");
      if (!element || !svg) return;
      const start = Date.parse(svg.getAttribute("data-visible-start-time")!);
      const end = Date.parse(svg.getAttribute("data-visible-end-time")!);
      const width = svg.getBoundingClientRect().width;
      seen.push({ scrollLeft: element.scrollLeft, time: start + (element.scrollLeft / width) * (end - start) });
    };
    const frame = () => {
      note();
      requestAnimationFrame(frame);
    };
    frame();
    document.addEventListener("scroll", note, true);
    (window as unknown as { scrollPlaces: typeof seen }).scrollPlaces = seen;
  });

const recorded = (page: Page) =>
  page.evaluate(() => {
    const seen = (window as unknown as { scrollPlaces: { scrollLeft: number; time: number }[] }).scrollPlaces;
    return seen.splice(0, seen.length);
  });

/** Opens the page and scrolls the chart to the middle of its way, as a swipe would; returns the view there. */
async function openScrolled(page: Page) {
  await page.goto(APP);
  await expect(chart(page)).toBeVisible();
  const first = await view(page);
  // Where the chart scrolls sideways it starts at the first day (REQ-583).
  expect(first.scrollWidth).toBeGreaterThan(first.clientWidth + 100);
  expect(first.scrollLeft).toBe(0);
  await scroll(page).evaluate((element) => {
    element.scrollLeft = Math.round((element.scrollWidth - element.clientWidth) / 2);
  });
  const scrolled = await view(page);
  expect(scrolled.scrollLeft).toBeGreaterThan(50);
  return scrolled;
}

/** Searches "Salta" in the place row and takes the hit. */
async function searchSalta(page: Page) {
  const field = location(page).getByRole("combobox", { name: "Search for a place" });
  await field.fill("Salta");
  await location(page).getByRole("option", { name: /Salta/ }).click();
  await expect(field).toHaveValue("Salta");
}

/** Chooses Matterhorn from the favourites. */
async function chooseMatterhorn(page: Page) {
  await location(page).getByRole("button", { name: "Show favourites" }).click();
  await location(page).getByRole("menu", { name: "Favourites" }).getByRole("menuitem", { name: "Matterhorn" }).click();
  await expect(location(page).getByRole("combobox")).toHaveValue("Matterhorn");
}

/** The chart names `name` (its own row, also where it is only kept for the picture). */
const chartShows = (page: Page, name: string) =>
  expect(page.getByTestId("meteogram-footer-location")).toContainText(name);

/** Every place noted since the last read stands at `time` (±1 h) and none at the chart's start. */
async function expectKept(page: Page, time: number) {
  const seen = await recorded(page);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.filter((place) => place.scrollLeft === 0)).toEqual([]);
  for (const place of seen) expect(Math.abs(place.time - time)).toBeLessThanOrEqual(HOUR);
  const now = await view(page);
  expect(Math.abs(now.time - time)).toBeLessThanOrEqual(HOUR);
}

test.describe("phone and tablet, the chart scrolling sideways (REQ-960)", () => {
  onlyIn(["phone", "tablet"], "only there the meteogram is wider than the screen and scrolls sideways (REQ-554, REQ-742)");

  test("REQ-960: another place by the search or from the favourites keeps the days shown, while and after it loads", async ({
    page,
  }) => {
    const before = await openScrolled(page);
    await record(page);

    // The search past midnight, its answer held back: the previous chart stands where it was.
    now = AFTER_MIDNIGHT;
    await page.clock.setFixedTime(AFTER_MIDNIGHT);
    holdAnswers();
    await searchSalta(page);
    await page.waitForTimeout(600);
    await expectKept(page, before.time);
    release();
    await chartShows(page, "Salta");
    // Salta's chart starts a day later: the same time stands elsewhere in pixels.
    await expect.poll(async () => (await view(page)).start).toBe(before.start + DAY);
    const salta = await view(page);
    expect(Math.abs(salta.scrollLeft - before.scrollLeft)).toBeGreaterThan(20);
    await expectKept(page, before.time);

    // A favourite, its answer held back as well.
    holdAnswers();
    await chooseMatterhorn(page);
    await page.waitForTimeout(600);
    await expectKept(page, before.time);
    release();
    await chartShows(page, "Matterhorn");
    await expectKept(page, before.time);

    // Back to Salta at once (no answer held back): still the same days.
    await searchSalta(page);
    await chartShows(page, "Salta");
    await page.waitForTimeout(300);
    await expectKept(page, before.time);
  });

  test("REQ-583: a new selection in the day slider still starts at its first day after a change of place", async ({
    page,
  }) => {
    const before = await openScrolled(page);
    await chooseMatterhorn(page);
    await chartShows(page, "Matterhorn");
    expect(Math.abs((await view(page)).time - before.time)).toBeLessThanOrEqual(HOUR);

    // Nothing focused: the key that removes yesterday (REQ-533) selects today to the last day.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const count = await page.getByTestId("day-card").count();
    await page.keyboard.press("Minus");
    const marker = page.getByTestId("day-slider-marker");
    await expect(marker).toHaveAttribute("data-start", "1");
    await expect(marker).toHaveAttribute("data-end", String(count - 1));
    await expect.poll(async () => (await view(page)).start).toBe(before.start + DAY);
    const today = await view(page);
    expect(today.scrollWidth).toBeGreaterThan(today.clientWidth);
    expect(today.scrollLeft).toBe(0);

    // Scrolled away and another place again: kept; all days again (`): their first day at the left edge.
    await scroll(page).evaluate((element) => {
      element.scrollLeft = Math.round((element.scrollWidth - element.clientWidth) / 2);
    });
    const scrolled = await view(page);
    expect(scrolled.scrollLeft).toBeGreaterThan(50);
    await searchSalta(page);
    await chartShows(page, "Salta");
    expect(Math.abs((await view(page)).time - scrolled.time)).toBeLessThanOrEqual(HOUR);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Backquote");
    await expect(marker).toHaveAttribute("data-start", "0");
    await expect.poll(async () => (await view(page)).start).toBe(before.start);
    expect((await view(page)).scrollLeft).toBe(0);
  });
});
