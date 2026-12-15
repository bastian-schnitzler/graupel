// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Model switching (REQ-932, REQ-933, REQ-935): the setting in the tab Models, the switch button in the details of a
 * weather chain model, the switch dialog, the chain the meteogram loads, a place change, switching the setting off and
 * a reload. The forecast is the fake Open-Meteo; the model data is the page's own. Runs in every device class, with
 * the model headers off so that the info buttons stand on the chain's cards everywhere (REQ-820).
 */
import { expect, test, type Locator, type Page } from "./fixtures.ts";
import { headerControl } from "./headerControls.ts";
import { fakeForecast } from "./openMeteo.ts";

const APP = "http://localhost:4175/";
/** Fixed time: Wednesday, 2 December 2026, 9:00 UTC. */
const FIXED_NOW = Date.UTC(2026, 11, 2, 9);

const INNSBRUCK = { name: "Innsbruck", lat: 47.2692, lon: 11.4041, elevation: 574 };
/** A point in Karelia: MET Nordic is the only short model there, ICON-EU and IFS have alternatives. */
const KARELIA = { name: "Karelia", lat: 64.5, lon: 33, elevation: 150 };
const GEOCODING = [
  { name: "München", latitude: 48.1374, longitude: 11.5755, elevation: 519, admin1: "Bavaria", country: "Germany" },
  { name: "Tokio", latitude: 35.6762, longitude: 139.6503, elevation: 40, admin1: "Tokyo", country: "Japan" },
];

const CLAEF = "geosphere_claef_austria";
const AROME = "meteofrance_arome_france";

test.use({ locale: "en-GB", timezoneId: "UTC" });

let errors: string[] = [];
let forecasts: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  forecasts = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.clock.setFixedTime(FIXED_NOW);
  await page.route("https://api.open-meteo.com/v1/forecast**", (route) => {
    forecasts.push(route.request().url());
    return fakeForecast(route, { now: FIXED_NOW });
  });
  await page.route("https://api.open-meteo.com/v1/elevation**", (route) => route.fulfill({ json: { elevation: [500] } }));
  await page.route("https://geocoding-api.open-meteo.com/**", (route) => {
    const name = new URL(route.request().url()).searchParams.get("name") ?? "";
    route.fulfill({ json: { results: GEOCODING.filter((place) => place.name.startsWith(name.slice(0, 3))) } });
  });
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

const chainRegion = (page: Page) => page.locator('[data-region="model-chain"]');
const weather = (page: Page) => chainRegion(page).getByRole("group", { name: "Weather chain" });
const clouds = (page: Page) => chainRegion(page).getByRole("group", { name: "Cloud chain" });
const card = (page: Page, id: string) => page.getByTestId(`model-card-${id}`);
const cardModels = (page: Page) =>
  weather(page)
    .locator(".model-card")
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-testid")?.replace(/^model-card-/, "")));
const details = (page: Page) => page.getByTestId("model-info-popover");
const switchButton = (page: Page) => page.getByTestId("model-switch-button");
const switchDialog = (page: Page) => page.getByTestId("model-switch-dialog");
const meteogram = (page: Page) => page.locator('[data-region="meteogram"]');

/** Starts at `place` with both chain cards shown, the model headers off and model switching on or off. */
async function open(page: Page, { on, place = INNSBRUCK }: { on: boolean; place?: typeof INNSBRUCK }) {
  await page.addInitScript(
    ({ on, place }) => {
      window.localStorage.setItem("graupel.showWeatherChain", "true");
      window.localStorage.setItem("graupel.showCloudChain", "true");
      window.localStorage.setItem("graupel.modelHeaders", "false");
      if (on && window.localStorage.getItem("graupel.modelSwitch") === null) {
        window.localStorage.setItem("graupel.modelSwitch", "true");
      }
      if (window.localStorage.getItem("graupel.lastPlace") === null) {
        window.localStorage.setItem("graupel.lastPlace", JSON.stringify(place));
      }
    },
    { on, place },
  );
  await page.goto(APP);
  await expect(meteogram(page).locator("svg.meteogram-svg-integrated")).toBeVisible();
  await expect(weather(page).locator(".model-card").first()).toBeVisible();
}

/** Opens the details of a card's model (a popover, on a phone a dialog). */
async function openDetails(page: Page, cardLocator: Locator) {
  await cardLocator.getByRole("button", { name: /^Details for / }).click();
  await expect(details(page)).toBeVisible();
}

async function closeDetails(page: Page) {
  await page.keyboard.press("Escape");
  await expect(details(page)).toHaveCount(0);
}

/** Opens the switch dialog of the weather chain model `id`. */
async function openSwitch(page: Page, id: string): Promise<Locator> {
  await openDetails(page, card(page, id));
  await switchButton(page).click();
  await expect(details(page)).toHaveCount(0);
  await expect(switchDialog(page)).toBeVisible();
  return switchDialog(page);
}

/** Switches the weather chain model `id` to `model` in the dialog. */
async function switchTo(page: Page, id: string, model: string) {
  const dialog = await openSwitch(page, id);
  await dialog.getByTestId("model-switch-select").selectOption(model);
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(switchDialog(page)).toHaveCount(0);
}

const requested = (model: string) => forecasts.some((url) => new URL(url).searchParams.get("models") === model);

async function settings(page: Page): Promise<Locator> {
  await (await headerControl(page, "button", "Settings")).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("tab", { name: "Models" }).click();
  return dialog;
}

async function search(page: Page, name: string) {
  const input = page.locator('[data-region="location"]').getByRole("combobox");
  await input.fill(name.slice(0, 4));
  await page.locator('[data-region="location"]').getByRole("option", { name: new RegExp(name) }).click();
  await expect(input).toHaveValue(name);
}

test.describe("setting „Model switching“ (REQ-932)", () => {
  test("stands in the tab Models after the model headers, off, with its text; on stays on after a reload", async ({
    page,
  }, testInfo) => {
    await open(page, { on: false });
    let dialog = await settings(page);
    const panel = dialog.getByRole("tabpanel");
    await expect(panel.getByRole("heading")).toHaveText(["Model chain", "Model headers", "Model switching"]);
    const checkbox = panel.getByRole("checkbox", { name: "Allow model switching" });
    await expect(checkbox).not.toBeChecked();
    await expect(panel.getByText(/Lets you choose another model with the same forecast length/)).toBeVisible();
    await checkbox.check();
    await page.screenshot({ path: testInfo.outputPath(`model-switch-setting-${testInfo.project.name}.png`) });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await page.reload();
    await expect(weather(page).locator(".model-card").first()).toBeVisible();
    dialog = await settings(page);
    await expect(dialog.getByRole("checkbox", { name: "Allow model switching" })).toBeChecked();
  });
});

test.describe("switch button and dialog (REQ-933)", () => {
  test("off: no switch button in the details", async ({ page }) => {
    await open(page, { on: false });
    await openDetails(page, card(page, CLAEF));
    await expect(switchButton(page)).toHaveCount(0);
  });

  test("on: a switch button for the weather chain, none for the cloud chain", async ({ page }, testInfo) => {
    await open(page, { on: true });
    await openDetails(page, clouds(page).locator(".model-card").first());
    await expect(switchButton(page)).toHaveCount(0);
    await closeDetails(page);

    await openDetails(page, card(page, CLAEF));
    await expect(switchButton(page)).toBeVisible();
    await expect(switchButton(page)).toHaveAccessibleName(/^Switch /);
    await page.screenshot({ path: testInfo.outputPath(`model-switch-button-${testInfo.project.name}.png`) });
  });

  test("the dropdown offers the short models with the auto model first; Apply loads the meteogram with AROME", async ({
    page,
  }, testInfo) => {
    await open(page, { on: true });
    expect(await cardModels(page)).toEqual([CLAEF, "icon_eu", "ecmwf_ifs"]);
    const dialog = await openSwitch(page, CLAEF);
    const options = dialog.getByTestId("model-switch-select").locator("option");
    await expect(options.first()).toHaveText(/\(default\)$/);
    const values = await options.evaluateAll((nodes) => nodes.map((node) => (node as HTMLOptionElement).value));
    expect(values[0]).toBe(CLAEF);
    expect(values).toEqual(expect.arrayContaining([AROME, "icon_d2", "meteoswiss_icon_ch1", "italia_meteo_arpae_icon_2i"]));
    expect(values).not.toContain("icon_eu");
    expect(values).not.toContain("ecmwf_ifs");
    await expect(options.filter({ hasText: "(default)" })).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath(`model-switch-dialog-${testInfo.project.name}.png`) });

    forecasts.length = 0;
    await dialog.getByTestId("model-switch-select").selectOption(AROME);
    await dialog.getByRole("button", { name: "Apply" }).click();
    await expect(switchDialog(page)).toHaveCount(0);
    await expect.poll(() => cardModels(page)).toEqual([AROME, "icon_eu", "ecmwf_ifs"]);
    await expect.poll(() => requested(AROME)).toBe(true);
    expect(requested(CLAEF)).toBe(false);

    // Back to the auto model: the auto chain again.
    await switchTo(page, AROME, CLAEF);
    await expect.poll(() => cardModels(page)).toEqual([CLAEF, "icon_eu", "ecmwf_ifs"]);
  });

  test("Cancel keeps the chain", async ({ page }) => {
    await open(page, { on: true });
    const dialog = await openSwitch(page, CLAEF);
    await dialog.getByTestId("model-switch-select").selectOption(AROME);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(switchDialog(page)).toHaveCount(0);
    expect(await cardModels(page)).toEqual([CLAEF, "icon_eu", "ecmwf_ifs"]);
  });

  test("no switch button for a model without an alternative at the place, the others keep theirs", async ({ page }) => {
    await open(page, { on: true, place: KARELIA });
    expect(await cardModels(page)).toEqual(["metno_nordic", "icon_eu", "ecmwf_ifs"]);
    await openDetails(page, card(page, "metno_nordic"));
    await expect(switchButton(page)).toHaveCount(0);
    await closeDetails(page);
    await openDetails(page, card(page, "icon_eu"));
    await expect(switchButton(page)).toBeVisible();
  });
});

test.describe("switched models after a place change, the setting off and a reload (REQ-932, REQ-935)", () => {
  test("a place from the search keeps AROME; a place outside its domain is the auto chain", async ({ page }) => {
    await open(page, { on: true });
    await switchTo(page, CLAEF, AROME);
    await expect.poll(() => cardModels(page)).toEqual([AROME, "icon_eu", "ecmwf_ifs"]);

    forecasts.length = 0;
    await search(page, "München");
    await expect.poll(() => cardModels(page)).toEqual([AROME, "icon_eu", "ecmwf_ifs"]);
    // The weather chain asks AROME instead of ICON-D2 (ICON-D2 stays first in the cloud chain).
    await expect.poll(() => requested(AROME)).toBe(true);

    forecasts.length = 0;
    await search(page, "Tokio");
    await expect.poll(() => cardModels(page)).toEqual(["jma_msm", "ecmwf_ifs"]);
    await expect.poll(() => requested("jma_msm")).toBe(true);
    expect(requested(AROME)).toBe(false);
  });

  test("switching the setting off brings the auto chain back at once", async ({ page }) => {
    await open(page, { on: true });
    await switchTo(page, CLAEF, AROME);
    await expect.poll(() => cardModels(page)).toEqual([AROME, "icon_eu", "ecmwf_ifs"]);
    const dialog = await settings(page);
    await dialog.getByRole("checkbox", { name: "Allow model switching" }).uncheck();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // The auto chain at once; its answers from the start are still in memory, so it needs no new request.
    await expect.poll(() => cardModels(page)).toEqual([CLAEF, "icon_eu", "ecmwf_ifs"]);
    await expect(page.getByTestId("forecast-loading")).toHaveCount(0);
    await openDetails(page, card(page, CLAEF));
    await expect(switchButton(page)).toHaveCount(0);
  });

  test("a reload starts from the auto chain (DEC-205)", async ({ page }) => {
    await open(page, { on: true });
    await switchTo(page, CLAEF, AROME);
    await expect.poll(() => cardModels(page)).toEqual([AROME, "icon_eu", "ecmwf_ifs"]);
    await page.reload();
    await expect(weather(page).locator(".model-card").first()).toBeVisible();
    await expect.poll(() => cardModels(page)).toEqual([CLAEF, "icon_eu", "ecmwf_ifs"]);
  });
});
