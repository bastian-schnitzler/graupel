// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Favourites keep the switched models (REQ-936): Innsbruck as a favourite with the auto chain and with AROME for the
 * short slot, the star after a switch, the models each entry opens with, the list with model switching off and on
 * again, the star removing one or every entry, and the labels of DEC-204 (desktop and tablet: the short names in
 * orange; phone: an orange dot). The forecast is the fake Open-Meteo, the clock fixed; runs in every device class with
 * the model headers off, so the info buttons stand on the chain's cards everywhere. The orange of the cards themselves
 * belongs to REQ-934; here only the models of the chain are checked.
 */
import { expect, test, type Locator, type Page } from "./fixtures.ts";
import { headerControl } from "./headerControls.ts";
import { fakeForecast } from "./openMeteo.ts";

const APP = "http://localhost:4175/";
/** Fixed time: Wednesday, 2 December 2026, 9:00 UTC. */
const FIXED_NOW = Date.UTC(2026, 11, 2, 9);

const INNSBRUCK = { name: "Innsbruck", lat: 47.2692, lon: 11.4041, elevation: 574 };
/** Innsbruck as a favourite stored since REQ-952: its elevation from the elevation API, marked so. */
const STORED_INNSBRUCK = { ...INNSBRUCK, elevationChecked: true };
const CLAEF = "geosphere_claef_austria";
const AROME = "meteofrance_arome_france";
const AUTO_CHAIN = [CLAEF, "icon_eu", "ecmwf_ifs"];
const AROME_CHAIN = [AROME, "icon_eu", "ecmwf_ifs"];
const SHORT_AROME = { category: "short", rank: 0, model: AROME };
/** The orange of the switched models in the list, light colour mode (LocationPicker.css). */
const ORANGE = "rgb(194, 65, 12)";

test.use({ locale: "en-GB", timezoneId: "UTC", storedFavorites: false });

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.clock.setFixedTime(FIXED_NOW);
  await page.route("https://api.open-meteo.com/v1/forecast**", (route) => fakeForecast(route, { now: FIXED_NOW }));
  await page.route("https://api.open-meteo.com/v1/elevation**", (route) => route.fulfill({ json: { elevation: [574] } }));
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

const region = (page: Page) => page.locator('[data-region="location"]');
const weather = (page: Page) =>
  page.locator('[data-region="model-chain"]').getByRole("group", { name: "Weather chain" });
const card = (page: Page, id: string) => page.getByTestId(`model-card-${id}`);
const cardModels = (page: Page) =>
  weather(page)
    .locator(".model-card")
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-testid")?.replace(/^model-card-/, "")));
const addStar = (page: Page) => region(page).getByRole("button", { name: "Add Innsbruck to favourites" });
const removeStar = (page: Page) => region(page).getByRole("button", { name: "Remove Innsbruck from favourites" });
const storedFavorites = (page: Page) =>
  page.evaluate(() => JSON.parse(window.localStorage.getItem("graupel.favorites") ?? "null") as unknown);

/** Starts at Innsbruck with the given favourites, both chain cards, the model headers off and model switching on. */
async function open(page: Page, favorites: unknown[] = []) {
  await page.addInitScript(
    ({ place, favorites }) => {
      window.localStorage.setItem("graupel.showWeatherChain", "true");
      window.localStorage.setItem("graupel.showCloudChain", "true");
      window.localStorage.setItem("graupel.modelHeaders", "false");
      if (window.localStorage.getItem("graupel.modelSwitch") === null) {
        window.localStorage.setItem("graupel.modelSwitch", "true");
      }
      if (window.localStorage.getItem("graupel.lastPlace") === null) {
        window.localStorage.setItem("graupel.lastPlace", JSON.stringify(place));
      }
      if (window.localStorage.getItem("graupel.favorites") === null) {
        window.localStorage.setItem("graupel.favorites", JSON.stringify(favorites));
      }
    },
    { place: INNSBRUCK, favorites },
  );
  await page.goto(APP);
  await expect(page.locator('[data-region="meteogram"] svg.meteogram-svg-integrated')).toBeVisible();
  await expect(weather(page).locator(".model-card").first()).toBeVisible();
  await expect.poll(() => cardModels(page)).toEqual(AUTO_CHAIN);
}

/** Switches the weather chain model `id` to `model` with its details and the switch dialog (REQ-933). */
async function switchTo(page: Page, id: string, model: string) {
  await card(page, id).getByRole("button", { name: /^Details for / }).click();
  await page.getByTestId("model-switch-button").click();
  const dialog = page.getByTestId("model-switch-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("model-switch-select").selectOption(model);
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(dialog).toHaveCount(0);
}

/** Opens the favourites menu (if closed) and returns it. */
async function menu(page: Page): Promise<Locator> {
  const arrow = region(page).getByRole("button", { name: "Show favourites" });
  if ((await arrow.getAttribute("aria-expanded")) !== "true") await arrow.click();
  const list = region(page).getByRole("menu", { name: "Favourites" });
  await expect(list).toBeVisible();
  return list;
}

const entries = (list: Locator) => list.locator(".split-button__item");

/** Turns model switching on or off in the tab Models of the settings. */
async function modelSwitching(page: Page, on: boolean) {
  await (await headerControl(page, "button", "Settings")).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("tab", { name: "Models" }).click();
  const checkbox = dialog.getByRole("checkbox", { name: "Allow model switching" });
  if (on) await checkbox.check();
  else await checkbox.uncheck();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
}

test.describe("favourites with switched models (REQ-936)", () => {
  test("Innsbruck auto and with AROME: two entries, each opens with its models; off one entry with auto, on again both", async ({
    page,
  }, testInfo) => {
    await open(page);

    // Innsbruck as a favourite with the auto chain.
    await addStar(page).click();
    await expect(removeStar(page)).toHaveAttribute("aria-pressed", "true");

    // Short switched to AROME: the star goes out; a press adds a second entry.
    await switchTo(page, CLAEF, AROME);
    await expect.poll(() => cardModels(page)).toEqual(AROME_CHAIN);
    await expect(addStar(page)).toHaveAttribute("aria-pressed", "false");
    await addStar(page).click();
    await expect(removeStar(page)).toHaveAttribute("aria-pressed", "true");
    expect(await storedFavorites(page)).toEqual([STORED_INNSBRUCK, { ...STORED_INNSBRUCK, switches: [SHORT_AROME] }]);

    let list = await menu(page);
    await expect(entries(list)).toHaveCount(2);
    await page.screenshot({ path: testInfo.outputPath(`favorite-model-switch-${testInfo.project.name}.png`) });

    // The first entry opens with the auto chain, the second with AROME.
    await entries(list).nth(0).click();
    await expect.poll(() => cardModels(page)).toEqual(AUTO_CHAIN);
    await expect(removeStar(page)).toHaveAttribute("aria-pressed", "true");
    list = await menu(page);
    await entries(list).nth(1).click();
    await expect.poll(() => cardModels(page)).toEqual(AROME_CHAIN);
    await expect(card(page, AROME)).toBeVisible();
    await expect(removeStar(page)).toHaveAttribute("aria-pressed", "true");

    // Model switching off: one entry for Innsbruck, which opens with the auto chain; the star is lit.
    await modelSwitching(page, false);
    await expect.poll(() => cardModels(page)).toEqual(AUTO_CHAIN);
    list = await menu(page);
    await expect(entries(list)).toHaveText(["Innsbruck"]);
    await entries(list).nth(0).click();
    await expect.poll(() => cardModels(page)).toEqual(AUTO_CHAIN);
    await expect(removeStar(page)).toHaveAttribute("aria-pressed", "true");

    // On again: both entries are back.
    await modelSwitching(page, true);
    list = await menu(page);
    await expect(entries(list)).toHaveCount(2);
    await entries(list).nth(1).click();
    await expect.poll(() => cardModels(page)).toEqual(AROME_CHAIN);
  });

  test("the lit star removes only the matching entry; with model switching off every entry of the place", async ({
    page,
  }) => {
    await open(page, [STORED_INNSBRUCK, { ...STORED_INNSBRUCK, switches: [SHORT_AROME] }]);
    let list = await menu(page);
    await entries(list).nth(1).click();
    await expect.poll(() => cardModels(page)).toEqual(AROME_CHAIN);
    await removeStar(page).click();
    await expect(addStar(page)).toHaveAttribute("aria-pressed", "false");
    expect(await storedFavorites(page)).toEqual([STORED_INNSBRUCK]);
    list = await menu(page);
    await expect(entries(list)).toHaveText(["Innsbruck"]);
    await region(page).getByRole("button", { name: "Show favourites" }).click();

    // Saved again with AROME, then removed with model switching off: every entry of Innsbruck goes.
    await addStar(page).click();
    expect(await storedFavorites(page)).toEqual([STORED_INNSBRUCK, { ...STORED_INNSBRUCK, switches: [SHORT_AROME] }]);
    await modelSwitching(page, false);
    await expect(removeStar(page)).toHaveAttribute("aria-pressed", "true");
    await removeStar(page).click();
    await expect(addStar(page)).toHaveAttribute("aria-pressed", "false");
    expect(await storedFavorites(page)).toEqual([]);
  });

  test("labels: desktop and tablet name AROME FR in orange, the phone shows an orange dot (DEC-204)", async ({
    page,
    deviceClass,
  }, testInfo) => {
    await open(page, [STORED_INNSBRUCK, { ...STORED_INNSBRUCK, switches: [SHORT_AROME] }]);
    const list = await menu(page);
    const items = entries(list);
    if (deviceClass === "phone") {
      await expect(items).toHaveText(["Innsbruck", "Innsbruck"]);
      await expect(items.nth(0).getByTestId("favorite-switched-dot")).toHaveCount(0);
      const dot = items.nth(1).getByRole("img", { name: "Switched models: AROME FR" });
      await expect(dot).toBeVisible();
      await expect(dot).toHaveCSS("background-color", ORANGE);
      await expect(list.getByTestId("favorite-switched-models")).toHaveCount(0);
    } else {
      await expect(items).toHaveText(["Innsbruck", "Innsbruck AROME FR"]);
      const names = items.nth(1).getByTestId("favorite-switched-models");
      await expect(names).toHaveText("AROME FR");
      await expect(names).toBeVisible();
      await expect(names).toHaveCSS("color", ORANGE);
      await expect(list.getByTestId("favorite-switched-dot")).toHaveCount(0);
    }
    await page.screenshot({ path: testInfo.outputPath(`favorite-model-switch-labels-${testInfo.project.name}.png`) });
  });
});
