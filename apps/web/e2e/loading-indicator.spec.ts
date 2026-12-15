// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * One loading display for every load (REQ-955), with Open-Meteo's answers held back. Three events load: (1) the first
 * load without a forecast and a reload (the desktop's button, the tablet's pull), (2) another place, (3) another chain
 * (here: a model switched in the model header, REQ-933). The first shows at once, the other two after 0.4 s.
 *
 * - PC and tablet (upright and turned): for each event exactly one display, the turning refresh symbol with "Loading
 *   forecast…" without a frame, in the middle of the place row's free room, between the controls of the place row and
 *   the buttons on the right, overlapping none; no box over the days, no card over the chart, no turning symbol in the
 *   place field. At the first load neither the day slider (with its "Horizon" box) nor the meteogram nor its legend
 *   stand until the load has ended.
 * - Phone: (1) keeps the day slider's box with its text (REQ-737); (2) and (3) only turn the place field's symbol,
 *   without text and without a card.
 * - Full-screen view (desktop, tablet): the display stands below the model headers.
 */
import { expect, onlyIn, test, type Locator, type Page } from "./fixtures.ts";
import { fakeForecast } from "./openMeteo.ts";
import { Finger } from "./touch.ts";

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

/** Lets the answers go and answers the later ones at once. */
function releaseAnswers() {
  hold = null;
  release();
}

test.beforeEach(async ({ page }) => {
  errors = [];
  hold = null;
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.clock.setFixedTime(FIXED_NOW);
  // With the legend switched on, to see that it waits for the first load too.
  await page.addInitScript(() => {
    if (window.localStorage.getItem("graupel.legend") === null) window.localStorage.setItem("graupel.legend", "true");
  });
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
const chart = (page: Page) => meteogram(page).locator("svg.meteogram-svg-integrated");
const message = (page: Page) => page.getByTestId("forecast-loading");
const slot = (page: Page) => page.getByTestId("header-status-slot");
const fieldIcon = (page: Page) => location(page).locator(".location__gps svg");
const infoButtons = (scope: Locator) => scope.getByTestId("model-header-info-button");

interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const overlaps = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * Where the display stands in the top row: its box and its symbol's, the slot's, the controls of the place row before
 * it, the buttons on the right (the header bar's, or a narrow tablet's menu) and every control of the top row.
 */
function measureRow(page: Page) {
  return page.evaluate(() => {
    const rect = (element: Element) => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return { left, right, top, bottom };
    };
    const shown = (element: Element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
    };
    const slot = document.querySelector('[data-testid="header-status-slot"]')!;
    const status = slot.querySelector('[data-testid="forecast-loading"]')!;
    const icon = status.querySelector('[data-testid="loading-status-icon"]')!;
    const before: Element[] = [];
    for (let sibling = slot.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      if (shown(sibling)) before.push(sibling);
    }
    const right = [
      ...document.querySelectorAll(
        '[data-region="header"] button, [data-region="header"] select, [data-testid="phone-menu"] button',
      ),
    ].filter(shown);
    const controls = [...document.querySelectorAll(".app__top button, .app__top input, .app__top select")].filter(
      (element) => shown(element) && !slot.contains(element),
    );
    return {
      status: rect(status),
      icon: rect(icon),
      slot: rect(slot),
      before: Math.max(...before.map((element) => rect(element).right)),
      right: Math.min(...right.map((element) => rect(element).left)),
      controls: controls.map((element) => ({ name: element.getAttribute("aria-label") ?? element.tagName, ...rect(element) })),
    };
  });
}

/**
 * Exactly one display, in the place row's slot: the turning symbol with "Loading forecast…" (the text at least as its
 * name, REQ-955 narrow tablet), without a frame, between the place row's controls and the buttons on the right in the
 * middle of the free room, overlapping no control; no box over the days, no card over the chart, no turning symbol in
 * the place field.
 */
async function expectOneHeaderDisplay(page: Page) {
  await expect(slot(page).getByTestId("forecast-loading")).toBeVisible();
  await expect(message(page)).toHaveCount(1);
  await expect(message(page)).toHaveAttribute("role", "status");
  await expect(message(page)).toContainText("Loading forecast…");
  await expect(page.getByText("Updating forecast…")).toHaveCount(0);
  await expect(page.getByTestId("day-slider-loading")).toHaveCount(0);
  await expect(meteogram(page).locator(".meteogram__status")).toHaveCount(0);
  await expect(location(page).locator(".location__loading-icon")).toHaveCount(0);
  await expect(fieldIcon(page)).toHaveAttribute("data-icon", "gps");
  const look = await message(page).evaluate((node) => {
    const style = getComputedStyle(node);
    return { border: style.borderTopWidth, background: style.backgroundColor, shadow: style.boxShadow };
  });
  expect(look).toEqual({ border: "0px", background: "rgba(0, 0, 0, 0)", shadow: "none" });
  const icon = message(page).getByTestId("loading-status-icon");
  await expect(icon).toBeVisible();
  expect(await icon.locator(".icon__turn").evaluate((node) => getComputedStyle(node).animationName)).toBe(
    "meteogram-status-turn",
  );

  const row = await measureRow(page);
  expect(row.status.left).toBeGreaterThanOrEqual(row.before - 0.5);
  expect(row.status.right).toBeLessThanOrEqual(row.right + 0.5);
  expect(row.icon.left).toBeGreaterThanOrEqual(row.before - 0.5);
  expect(row.icon.right).toBeLessThanOrEqual(row.right + 0.5);
  for (const control of row.controls) expect(overlaps(row.status, control), control.name).toBe(false);
  // In the middle of the slot, the free room.
  const middle = (box: Rect) => (box.left + box.right) / 2;
  expect(Math.abs(middle(row.status) - middle(row.slot))).toBeLessThanOrEqual(2);
}

/** Nothing loads any more: no display anywhere, the field's crosshair back. */
async function expectNoDisplay(page: Page) {
  await expect(message(page)).toHaveCount(0);
  await expect(page.getByText("Loading forecast…")).toHaveCount(0);
  await expect(location(page).locator(".location__loading-icon")).toHaveCount(0);
}

async function open(page: Page) {
  await page.goto(APP);
  await expect(chart(page)).toBeVisible();
  await expectNoDisplay(page);
}

/** Starts at Innsbruck with model switching on (REQ-932) and the model headers with their info buttons. */
async function openWithSwitching(page: Page) {
  await page.addInitScript((place) => {
    if (window.localStorage.getItem("graupel.modelSwitch") === null) {
      window.localStorage.setItem("graupel.modelSwitch", "true");
    }
    if (window.localStorage.getItem("graupel.lastPlace") === null) {
      window.localStorage.setItem("graupel.lastPlace", JSON.stringify(place));
    }
  }, INNSBRUCK);
  await open(page);
  await expect(infoButtons(meteogram(page)).first()).toBeVisible();
}

/** Event (2): chooses Matterhorn from the favourites. */
async function chooseMatterhorn(page: Page) {
  await location(page).getByRole("button", { name: "Show favourites" }).click();
  await location(page).getByRole("menu", { name: "Favourites" }).getByRole("menuitem", { name: "Matterhorn" }).click();
  await expect(location(page).getByRole("combobox")).toHaveValue("Matterhorn");
}

/** Event (3): switches C-LAEF to AROME in the model header (REQ-933): a new chain loads. */
async function switchModel(page: Page) {
  await infoButtons(meteogram(page)).and(page.getByRole("button", { name: "Details for GeoSphere C-LAEF Austria" })).click();
  await page.getByTestId("model-switch-button").click();
  const dialog = page.getByTestId("model-switch-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("model-switch-select").selectOption(AROME);
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(dialog).toHaveCount(0);
}

/** Pulls the chart down by 80 px and keeps the finger there (REQ-638). */
async function pullChart(page: Page) {
  const area = (await page.getByTestId("meteogram-scroll").boundingBox())!;
  const finger = await Finger.down(page, Math.round(area.x + area.width * 0.4), Math.round(area.y + area.height * 0.3));
  await finger.move(0, 80);
  return finger;
}

test.describe("PC and tablet (REQ-955)", () => {
  onlyIn(["desktop", "tablet"], "the place row's display is a PC's and a tablet's; the phone: below");

  test("REQ-955: (1) first load: the display in the place row; no Horizon box, day slider, meteogram or legend until it ends", async ({
    page,
  }) => {
    holdAnswers();
    await page.goto(APP);
    await expectOneHeaderDisplay(page);
    await expect(page.locator('[data-region="day-slider"]')).toHaveCount(0);
    await expect(page.getByTestId("day-slider-label")).toHaveCount(0);
    await expect(page.getByTestId("day-slider-empty")).toHaveCount(0);
    await expect(meteogram(page)).toHaveCount(0);
    await expect(page.getByTestId("meteogram-legend")).toHaveCount(0);
    // Still so once the load takes a while.
    await page.waitForTimeout(600);
    await expect(message(page)).toHaveCount(1);
    await expect(page.locator('[data-region="day-slider"]')).toHaveCount(0);
    await expect(meteogram(page)).toHaveCount(0);
    await expect(page.getByTestId("meteogram-legend")).toHaveCount(0);

    releaseAnswers();
    await expect(chart(page)).toBeVisible();
    await expect(page.getByTestId("day-card").first()).toBeVisible();
    await expect(page.getByTestId("meteogram-legend")).toBeVisible();
    await expectNoDisplay(page);
  });

  test("REQ-955: (1) reload: the desktop's button, the tablet's pull with the symbol in the middle of the place row", async ({
    page,
    deviceClass,
  }) => {
    await open(page);
    const slider = (await page.locator('[data-region="day-slider"]').boundingBox())!;
    holdAnswers();
    if (deviceClass === "desktop") {
      await page.getByRole("button", { name: "Reload the forecast" }).click();
    } else {
      const finger = await pullChart(page);
      // While pulled: the symbol alone, in the middle of the place row, no box over the days.
      const symbol = slot(page).getByTestId("loading-status-pull");
      await expect(symbol).toBeVisible();
      await expect(page.getByTestId("day-slider-loading")).toHaveCount(0);
      const [box, room] = [(await symbol.boundingBox())!, (await slot(page).boundingBox())!];
      expect(Math.abs(box.x + box.width / 2 - (room.x + room.width / 2))).toBeLessThanOrEqual(2);
      await finger.up();
    }
    await expectOneHeaderDisplay(page);
    // The days and the chart stay meanwhile.
    expect(await page.locator('[data-region="day-slider"]').boundingBox()).toEqual(slider);
    await expect(chart(page)).toBeVisible();
    releaseAnswers();
    await expectNoDisplay(page);
  });

  test("REQ-955: (2) another place: the display in the place row after the delay", async ({ page }) => {
    await open(page);
    holdAnswers();
    await chooseMatterhorn(page);
    await expectOneHeaderDisplay(page);
    await expect(chart(page)).toBeVisible();
    releaseAnswers();
    await expectNoDisplay(page);
    await expect(chart(page)).toBeVisible();
  });

  test("REQ-955: (3) another chain: the display in the place row after the delay", async ({ page }) => {
    await openWithSwitching(page);
    holdAnswers();
    await switchModel(page);
    await expectOneHeaderDisplay(page);
    await expect(chart(page)).toBeVisible();
    releaseAnswers();
    await expectNoDisplay(page);
  });
});

test.describe("phone (REQ-955)", () => {
  onlyIn("phone", "the phone keeps the day slider's box and the place field's symbol");

  /** No text and no card: only the place field's symbol turns. */
  async function expectFieldSymbolOnly(page: Page) {
    await expect(fieldIcon(page)).toHaveAttribute("data-icon", "refresh");
    await expect(location(page).locator(".location__loading-icon")).toBeVisible();
    const turn = fieldIcon(page).locator(".icon__turn");
    expect(await turn.evaluate((node) => getComputedStyle(node).animationName)).toBe("location-loading-turn");
    await expect(message(page)).toHaveCount(0);
    await expect(page.getByText("Loading forecast…")).toHaveCount(0);
    await expect(page.locator(".meteogram__status")).toHaveCount(0);
    await expect(page.getByTestId("day-slider-loading")).not.toHaveAttribute("data-loading");
    await expect(page.getByTestId("header-status-slot")).toHaveCount(0);
  }

  test("REQ-955: (1) first load and reload: the day slider's box with its text (REQ-737)", async ({ page }) => {
    holdAnswers();
    await page.goto(APP);
    const slider = page.locator('[data-region="day-slider"]');
    await expect(slider.getByTestId("forecast-loading")).toHaveText("Loading forecast…");
    await expect(message(page)).toHaveCount(1);
    await expect(fieldIcon(page)).toHaveAttribute("data-icon", "gps");
    releaseAnswers();
    await expect(chart(page)).toBeVisible();
    await expectNoDisplay(page);

    holdAnswers();
    const finger = await pullChart(page);
    await finger.up();
    await expect(page.getByTestId("day-slider-loading")).toHaveAttribute("data-loading", "");
    await expect(slider.getByTestId("forecast-loading")).toHaveText("Loading forecast…");
    await expect(message(page)).toHaveCount(1);
    await expect(fieldIcon(page)).toHaveAttribute("data-icon", "gps");
    releaseAnswers();
    await expectNoDisplay(page);
  });

  test("REQ-955: (2) another place: only the place field's symbol turns, no text, no card", async ({ page }) => {
    await open(page);
    holdAnswers();
    await chooseMatterhorn(page);
    await expectFieldSymbolOnly(page);
    await page.waitForTimeout(600);
    await expectFieldSymbolOnly(page);
    releaseAnswers();
    await expect(fieldIcon(page)).toHaveAttribute("data-icon", "gps");
    await expectNoDisplay(page);
  });

  test("REQ-955: (3) another chain: only the place field's symbol turns, no text, no card", async ({ page }) => {
    await openWithSwitching(page);
    holdAnswers();
    await switchModel(page);
    await expectFieldSymbolOnly(page);
    releaseAnswers();
    await expect(fieldIcon(page)).toHaveAttribute("data-icon", "gps");
    await expectNoDisplay(page);
  });
});

test.describe("full-screen view (REQ-955)", () => {
  onlyIn(["desktop", "tablet"], "the phone opens the view by turning: updating-message.spec.ts");

  test("REQ-955: the display stands below the model headers, covering none of them", async ({ page }, testInfo) => {
    await openWithSwitching(page);
    holdAnswers();
    await chooseMatterhorn(page);
    await expect(slot(page).getByTestId("forecast-loading")).toBeVisible();
    await page
      .getByTestId("meteogram-fullscreen-open")
      .or(page.getByRole("button", { name: "Show the meteogram full screen" }))
      .first()
      .click();
    const dialog = page.getByRole("dialog", { name: "Meteogram (full screen)" });
    await expect(dialog.locator('svg[data-render-mode="fullscreen"]')).toBeVisible();
    const status = dialog.getByTestId("forecast-loading");
    await expect(status).toHaveText("Loading forecast…");
    await expect(status.getByTestId("loading-status-icon")).toBeVisible();
    await expect(message(page)).toHaveCount(1);
    await expect(status).toHaveAttribute("data-below-headers", "");
    const { headers, buttons, box } = await dialog.evaluate((root) => {
      const rect = (element: Element) => {
        const { left, right, top, bottom } = element.getBoundingClientRect();
        return { left, right, top, bottom };
      };
      return {
        headers: [...root.querySelectorAll('[data-testid="model-header-shape"]')].map(rect),
        buttons: [...root.querySelectorAll('[data-testid="model-header-info-button"]')].map(rect),
        box: rect(root.querySelector('[data-testid="forecast-loading"]')!),
      };
    });
    expect(headers.length).toBeGreaterThan(0);
    const lowest = Math.max(...headers.map((header) => header.bottom));
    expect(box.top).toBeGreaterThanOrEqual(lowest);
    expect(box.top - lowest).toBeLessThan(12);
    for (const other of [...headers, ...buttons]) expect(overlaps(box, other), JSON.stringify(other)).toBe(false);
    await dialog.screenshot({ path: testInfo.outputPath(`loading-fullscreen-${testInfo.project.name}.png`) });
    releaseAnswers();
    await expect(message(page)).toHaveCount(0);
  });
});
