// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The loading display while a new place or a new chain loads for a while (REQ-940, REQ-955; it replaced "Updating
 * forecast…" of REQ-497 and REQ-938), with Open-Meteo's answers held back. On a PC and a tablet "Loading forecast…"
 * stands in the free room of the place row, between the favourites and the buttons on the right, as plain text without
 * frame, background or shadow, the turning refresh symbol before it; no card over the meteogram, whose info buttons
 * stay free to click, and neither the meteogram nor the place row moves. In the full-screen view, which covers that
 * row, it lies over the chart below the row of the model headers, in every class, and covers none of them nor their
 * info buttons, without frame. A phone shows only the place field's turning symbol (loading-indicator.spec.ts).
 */
import { expect, onlyIn, ownDevice, test, type Locator, type Page } from "./fixtures.ts";
import { fakeForecast } from "./openMeteo.ts";

const APP = "http://localhost:4175/";
/** Fixed time: Wednesday, 2 December 2026, 9:00 UTC. */
const FIXED_NOW = Date.UTC(2026, 11, 2, 9);

const INNSBRUCK = { name: "Innsbruck", lat: 47.2692, lon: 11.4041, elevation: 574 };
const AROME = "meteofrance_arome_france";

test.use({ locale: "en-GB", timezoneId: "UTC" });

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

const location = (page: Page) => page.locator('[data-region="location"]');
const meteogram = (page: Page) => page.locator('[data-region="meteogram"]');
const fullscreen = (page: Page) => page.getByRole("dialog", { name: "Meteogram (full screen)" });
const message = (page: Page) => page.getByTestId("forecast-loading");
const infoButtons = (scope: Locator) => scope.getByTestId("model-header-info-button");

interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const overlaps = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** The model headers' boxes and the info buttons in `scope`, and the message's box, measured on the page. */
function measure(scope: Locator) {
  return scope.evaluate((root) => {
    const rect = (element: Element) => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return { left, right, top, bottom };
    };
    const status = root.querySelector('[data-testid="forecast-loading"]');
    return {
      headers: [...root.querySelectorAll('[data-testid="model-header-shape"]')].map(rect),
      buttons: [...root.querySelectorAll('[data-testid="model-header-info-button"]')].map(rect),
      status: status ? rect(status) : null,
    };
  });
}

/** Checks that the message in `scope` stands below the model headers' row and covers no header nor info button. */
async function expectBelowHeaders(scope: Locator) {
  const { headers, buttons, status } = await measure(scope);
  expect(headers.length).toBeGreaterThan(0);
  expect(status).not.toBeNull();
  const lowest = Math.max(...headers.map((header) => header.bottom));
  expect(status!.top).toBeGreaterThanOrEqual(lowest);
  // Close below them, not somewhere down in the chart.
  expect(status!.top - lowest).toBeLessThan(12);
  for (const box of [...headers, ...buttons]) expect(overlaps(status!, box), JSON.stringify(box)).toBe(false);
}

/** The message's frame, background and shadow. */
function look(element: Locator) {
  return element.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      border: style.borderTopWidth,
      background: style.backgroundColor,
      shadow: style.boxShadow,
    };
  });
}

const PLAIN = { border: "0px", background: "rgba(0, 0, 0, 0)", shadow: "none" };

/** The turning refresh symbol in the message, with its animation (as the place field's, REQ-751). */
async function expectTurningSymbol(scope: Locator) {
  const icon = scope.getByTestId("loading-status-icon");
  await expect(icon).toBeVisible();
  const animation = await icon.locator(".icon__turn").evaluate((node) => getComputedStyle(node).animationName);
  expect(animation).toBe("meteogram-status-turn");
}

/** Chooses Matterhorn from the favourites. */
async function chooseMatterhorn(page: Page) {
  await location(page).getByRole("button", { name: "Show favourites" }).click();
  await location(page).getByRole("menu", { name: "Favourites" }).getByRole("menuitem", { name: "Matterhorn" }).click();
  await expect(location(page).getByRole("combobox")).toHaveValue("Matterhorn");
}

test.describe("desktop (REQ-940, REQ-955)", () => {
  onlyIn("desktop", "the place row with the header bar's language beside it is the desktop's; the tablet: below");

  /** Starts with the weather chain hidden: the model headers carry the info buttons (REQ-643). */
  async function open(page: Page) {
    await page.goto(APP);
    await expect(meteogram(page).locator("svg.meteogram-svg-integrated")).toBeVisible();
    await expect(infoButtons(meteogram(page)).first()).toBeVisible();
    await expect(message(page)).toHaveCount(0);
  }

  test("plain text with the turning symbol in the middle of the place row; the meteogram stays free", async ({
    page,
  }, testInfo) => {
    await open(page);
    const top = page.locator(".app__top");
    const before = { top: (await top.boundingBox())!, scroll: (await page.getByTestId("meteogram-scroll").boundingBox())! };

    holdAnswers();
    await chooseMatterhorn(page);
    await expect(message(page)).toHaveText("Loading forecast…");
    await expect(page.getByText("Updating forecast…")).toHaveCount(0);
    // In the place row, not over the meteogram.
    await expect(location(page).getByTestId("forecast-loading")).toBeVisible();
    await expect(meteogram(page).getByTestId("forecast-loading")).toHaveCount(0);
    await expect(meteogram(page).locator(".meteogram__status")).toHaveCount(0);
    await expect(message(page)).toHaveAttribute("role", "status");
    expect(await look(message(page))).toEqual(PLAIN);
    await expectTurningSymbol(message(page));

    // Between the favourites and the language, in the middle of the free room there.
    const box = (await message(page).boundingBox())!;
    const favorites = (await location(page).getByRole("button", { name: "Show favourites" }).boundingBox())!;
    const language = (await page.locator('[data-region="header"]').getByRole("combobox", { name: "Language" }).boundingBox())!;
    expect(box.x).toBeGreaterThan(favorites.x + favorites.width);
    expect(box.x + box.width).toBeLessThan(language.x);
    const slot = (await page.getByTestId("header-status-slot").boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - (slot.x + slot.width / 2))).toBeLessThanOrEqual(2);
    // On the row's line, which keeps its height; nothing moves.
    const field = (await location(page).locator(".location__field").boundingBox())!;
    expect(Math.abs(box.y + box.height / 2 - (field.y + field.height / 2))).toBeLessThanOrEqual(1.5);
    expect((await top.boundingBox())!).toEqual(before.top);
    expect((await page.getByTestId("meteogram-scroll").boundingBox())!).toEqual(before.scroll);
    await page.screenshot({ path: testInfo.outputPath("updating-desktop.png") });

    // The info button of a header in the middle stays free and opens its popover.
    const chart = (await meteogram(page).boundingBox())!;
    const middle = chart.x + chart.width / 2;
    const buttons = infoButtons(meteogram(page));
    const centres = await buttons.evaluateAll((nodes) =>
      nodes.map((node) => {
        const { left, right } = node.getBoundingClientRect();
        return (left + right) / 2;
      }),
    );
    expect(centres.length).toBeGreaterThan(0);
    const nearest = centres.reduce((best, centre, index) =>
      Math.abs(centre - middle) < Math.abs(centres[best]! - middle) ? index : best, 0);
    const button = buttons.nth(nearest);
    const free = await button.evaluate((node) => {
      const { left, right, top, bottom } = node.getBoundingClientRect();
      const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      return hit !== null && node.contains(hit);
    });
    expect(free).toBe(true);
    await button.click();
    await expect(page.getByTestId("model-info-popover")).toBeVisible();
    await expect(message(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("model-info-popover")).toHaveCount(0);

    release();
    await expect(message(page)).toHaveCount(0);
    await expect(page.getByTestId("header-status-slot")).toBeEmpty();
    expect((await top.boundingBox())!).toEqual(before.top);
  });

  test("in the full-screen view below the model headers, without frame", async ({ page }, testInfo) => {
    await open(page);
    holdAnswers();
    await chooseMatterhorn(page);
    await expect(location(page).getByTestId("forecast-loading")).toBeVisible();
    await page.getByRole("button", { name: "Show the meteogram full screen" }).click();
    const dialog = fullscreen(page);
    await expect(dialog.locator('svg[data-render-mode="fullscreen"]')).toBeVisible();
    await expect(dialog.getByTestId("forecast-loading")).toHaveText("Loading forecast…");
    await expect(message(page)).toHaveCount(1);
    await expect(dialog.getByTestId("forecast-loading")).toHaveAttribute("data-below-headers", "");
    await expectBelowHeaders(dialog);
    // Without frame and shadow; the card's background keeps it legible over the day labels.
    const fullscreenLook = await look(dialog.getByTestId("forecast-loading"));
    expect(fullscreenLook.border).toBe("0px");
    expect(fullscreenLook.shadow).toBe("none");
    expect(fullscreenLook.background).not.toBe(PLAIN.background);
    await expectTurningSymbol(dialog.getByTestId("forecast-loading"));
    await dialog.screenshot({ path: testInfo.outputPath("updating-desktop-fullscreen.png") });

    release();
    await expect(message(page)).toHaveCount(0);
  });
});

/**
 * Starts at Innsbruck with model switching on (REQ-932) and the model headers on, which carry the info buttons on a
 * phone and a tablet (REQ-820).
 */
async function openWithSwitching(page: Page) {
  await page.addInitScript((place) => {
    if (window.localStorage.getItem("graupel.modelSwitch") === null) {
      window.localStorage.setItem("graupel.modelSwitch", "true");
    }
    if (window.localStorage.getItem("graupel.lastPlace") === null) {
      window.localStorage.setItem("graupel.lastPlace", JSON.stringify(place));
    }
  }, INNSBRUCK);
  await page.goto(APP);
  await expect(meteogram(page).locator("svg.meteogram-svg-integrated")).toBeVisible();
  await expect(meteogram(page).locator('[data-testid="model-header-shape"]').first()).toBeVisible();
  await expect(infoButtons(meteogram(page)).first()).toBeVisible();
}

/**
 * Switches CLAEF to AROME (REQ-933) from its info button in the model header while the answers are held: a new chain
 * loads, the third event of REQ-955.
 */
async function switchWhileHeld(page: Page) {
  holdAnswers();
  await infoButtons(meteogram(page)).and(page.getByRole("button", { name: "Details for GeoSphere C-LAEF Austria" })).click();
  await page.getByTestId("model-switch-button").click();
  const dialog = page.getByTestId("model-switch-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("model-switch-select").selectOption(AROME);
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(dialog).toHaveCount(0);
}

test.describe("tablet (REQ-955)", () => {
  onlyIn("tablet", "the tablet's place row, with its header bar or its menu on the right");

  test("the display stands in the place row, nothing over the chart; in the full-screen view below the model headers", async ({
    page,
  }, testInfo) => {
    await openWithSwitching(page);
    const scroll = (await page.getByTestId("meteogram-scroll").boundingBox())!;
    await switchWhileHeld(page);
    await expect(message(page)).toHaveText("Loading forecast…");
    await expect(message(page)).toHaveCount(1);
    await expect(location(page).getByTestId("header-status-slot").getByTestId("forecast-loading")).toBeVisible();
    await expect(meteogram(page).locator(".meteogram__status")).toHaveCount(0);
    expect(await look(message(page))).toEqual(PLAIN);
    await expectTurningSymbol(message(page));
    // No turning symbol in the place field (REQ-753 dropped), and the chart has not moved.
    await expect(location(page).locator(".location__loading-icon")).toHaveCount(0);
    expect((await page.getByTestId("meteogram-scroll").boundingBox())!).toEqual(scroll);
    await page.screenshot({ path: testInfo.outputPath(`updating-${testInfo.project.name}.png`) });

    // The tablet's full-screen button in the footer (REQ-728).
    await page.getByTestId("meteogram-fullscreen-open").click();
    const dialog = fullscreen(page);
    await expect(dialog.locator('svg[data-render-mode="fullscreen"]')).toBeVisible();
    await expect(dialog.getByTestId("forecast-loading")).toHaveText("Loading forecast…");
    await expect(message(page)).toHaveCount(1);
    await expect(dialog.getByTestId("forecast-loading")).toHaveAttribute("data-below-headers", "");
    await expectBelowHeaders(dialog);
    await dialog.screenshot({ path: testInfo.outputPath(`updating-${testInfo.project.name}-fullscreen.png`) });

    release();
    await expect(message(page)).toHaveCount(0);
  });
});

test.describe("phone turned to the full-screen view (REQ-955)", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  ownDevice();

  test("upright only the place field's symbol turns; turned, the view shows the display below its model headers", async ({
    page,
  }, testInfo) => {
    await openWithSwitching(page);
    await switchWhileHeld(page);
    await expect(location(page).locator(".location__loading-icon")).toBeVisible();
    await expect(message(page)).toHaveCount(0);
    // Turned: the view opens (REQ-454) with the display below its model headers.
    await page.setViewportSize({ width: 844, height: 390 });
    const dialog = fullscreen(page);
    await expect(dialog.locator('svg[data-render-mode="fullscreen"]')).toBeVisible();
    await expect(dialog.getByTestId("forecast-loading")).toHaveText("Loading forecast…");
    await expect(message(page)).toHaveCount(1);
    await expect(dialog.getByTestId("forecast-loading")).toHaveAttribute("data-below-headers", "");
    await expectBelowHeaders(dialog);
    await dialog.screenshot({ path: testInfo.outputPath("updating-phone-fullscreen.png") });
    release();
    await expect(message(page)).toHaveCount(0);
  });
});
