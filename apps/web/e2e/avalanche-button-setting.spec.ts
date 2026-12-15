// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * REQ-920: the tab Design of the settings offers the avalanche report button, Yes or No, No by default; the choice stays
 * after reloading. With No the page asks no avalanche warning service and loads no region boundaries, also not after a
 * new place is chosen. Runs in every device class.
 */
import { expect, test, type Locator, type Page } from "./fixtures.ts";
import { headerControl } from "./headerControls.ts";
import { fakeForecast } from "./openMeteo.ts";

const APP = "http://localhost:4175/";
/** Fixed time: Tuesday, 1 December 2026, 15:00 UTC. */
const FIXED_NOW = Date.UTC(2026, 11, 1, 15);
const SECTION = "Show the “Avalanche report” button";
/** Requests that belong to the avalanche report (REQ-921): bulletins and region boundaries. */
const AVALANCHE_REQUEST = /avalanche\.report|eaws|avalanche-regions|lawinen/i;

test.use({ locale: "en-GB", timezoneId: "UTC" });

let errors: string[] = [];
let avalancheRequests: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  avalancheRequests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("request", (request) => {
    if (AVALANCHE_REQUEST.test(request.url())) avalancheRequests.push(request.url());
  });
  await page.clock.setFixedTime(FIXED_NOW);
  await page.route("https://api.open-meteo.com/v1/forecast**", (route) => fakeForecast(route, { now: FIXED_NOW }));
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

async function load(page: Page) {
  await page.goto(APP);
  await expect(page.locator('[data-region="meteogram"] svg.meteogram-svg-integrated')).toBeVisible();
}

/** Opens the settings from the header bar or the phone's menu; the tab Design is selected. */
async function openSettings(page: Page): Promise<Locator> {
  await (await headerControl(page, "button", "Settings")).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "Design" })).toHaveAttribute("aria-selected", "true");
  return dialog;
}

const group = (dialog: Locator) => dialog.getByRole("tabpanel").getByRole("radiogroup", { name: SECTION });

/** Chooses Yes or No in the section and closes the settings. */
async function choose(page: Page, answer: "Yes" | "No") {
  const dialog = await openSettings(page);
  await group(dialog).getByRole("radio", { name: answer }).check();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

/** The section's choice as the settings show it. */
async function shownChoice(page: Page) {
  const dialog = await openSettings(page);
  const yes = await group(dialog).getByRole("radio", { name: "Yes" }).isChecked();
  const no = await group(dialog).getByRole("radio", { name: "No" }).isChecked();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  return yes && !no ? "Yes" : no && !yes ? "No" : "both or none";
}

test("the section stands in the tab Design after colour mode and map, with No chosen (REQ-920)", async ({ page }) => {
  await load(page);
  const dialog = await openSettings(page);
  const panel = dialog.getByRole("tabpanel");
  await expect(panel.getByRole("heading").nth(2)).toHaveText(SECTION);
  await expect(group(dialog).locator("label")).toHaveText(["Yes", "No"]);
  await expect(group(dialog).getByRole("radio", { name: "No" })).toBeChecked();
  // Inside the popup, without sideways scrolling.
  const popup = (await dialog.boundingBox())!;
  const box = (await group(dialog).boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(popup.x + popup.width + 0.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("Yes is kept after reloading, No again too (REQ-920)", async ({ page }) => {
  await load(page);
  await choose(page, "Yes");
  expect(await page.evaluate(() => localStorage.getItem("graupel.avalancheButton"))).toBe("true");
  await page.reload();
  await expect(page.locator('[data-region="meteogram"] svg.meteogram-svg-integrated')).toBeVisible();
  expect(await shownChoice(page)).toBe("Yes");

  await choose(page, "No");
  expect(await page.evaluate(() => localStorage.getItem("graupel.avalancheButton"))).toBeNull();
  await page.reload();
  await expect(page.locator('[data-region="meteogram"] svg.meteogram-svg-integrated')).toBeVisible();
  expect(await shownChoice(page)).toBe("No");
});

test("with No the page asks no avalanche warning service, also after choosing a place (REQ-920)", async ({ page }) => {
  // A place in the Alps from the search, so that a lookup would have something to look up.
  await page.route("https://geocoding-api.open-meteo.com/**", (route) =>
    route.fulfill({
      json: {
        results: [
          { id: 1, name: "Sölden", latitude: 46.966, longitude: 11.007, elevation: 1368, country_code: "AT", country: "Austria", admin1: "Tyrol" },
        ],
      },
    }),
  );
  await load(page);
  const field = page.locator('[data-region="location"]').getByRole("combobox").first();
  await field.fill("Sölden");
  await page.getByRole("option", { name: /Sölden/ }).first().click();
  await expect(page.locator('[data-region="meteogram"] svg.meteogram-svg-integrated')).toBeVisible();
  // Give a lookup the time it would need to start.
  await page.clock.runFor(2_000);
  expect(avalancheRequests).toEqual([]);
});
