// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * "Reset models" (REQ-959, REQ-973): without the user's own model choice there is none; after a switched model (REQ-933)
 * or a moved boundary (REQ-481) there is, on a phone as the last group of its menu, on the desktop as a symbol with a
 * tooltip in the room left of the plot, level with the copy button (REQ-613), on a tablet as the last button of the
 * footer's row after full screen, also with the phone's place row and its menu, which then has no such entry. A reset
 * gives the chain of the place's first visit: no orange, the boundaries back, the star follows the chain (REQ-936). The
 * forecast is the fake Open-Meteo, the clock fixed; runs in every device class.
 */
import { expect, onlyIn, test, type DeviceClass, type Locator, type Page } from "./fixtures.ts";
import { fakeForecast } from "./openMeteo.ts";

const APP = "http://localhost:4175/";
/** Fixed time: Wednesday, 2 December 2026, 9:00 UTC. */
const FIXED_NOW = Date.UTC(2026, 11, 2, 9);

const INNSBRUCK = { name: "Innsbruck", lat: 47.2692, lon: 11.4041, elevation: 574 };
/** Innsbruck as a favourite stored since REQ-952, with AROME for the short slot (REQ-936). */
const INNSBRUCK_AROME = {
  ...INNSBRUCK,
  elevationChecked: true,
  switches: [{ category: "short", rank: 0, model: "meteofrance_arome_france" }],
};
const CLAEF = "geosphere_claef_austria";
const AROME = "meteofrance_arome_france";
const AUTO_CHAIN = [CLAEF, "icon_eu", "ecmwf_ifs"];
const AROME_CHAIN = [AROME, "icon_eu", "ecmwf_ifs"];
const RESET = "Reset models";
const COPY = "Copy the meteogram as a picture";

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
const meteogram = (page: Page) => page.locator('[data-region="meteogram"]');
const chart = (page: Page) => meteogram(page).locator("svg.meteogram-svg-integrated");
const card = (page: Page, id: string) => page.getByTestId(`model-card-${id}`);
const resetButton = (page: Page) => page.getByTestId("meteogram-reset-models");
const addStar = (page: Page) => region(page).getByRole("button", { name: "Add Innsbruck to favourites" });
const removeStar = (page: Page) => region(page).getByRole("button", { name: "Remove Innsbruck from favourites" });
const menuButton = (page: Page) => page.getByTestId("phone-menu").getByRole("button", { name: "Menu" });
const menuPanel = (page: Page) => page.getByTestId("phone-menu-panel");

/** The weather chain's cards in order: catalogue id, colour and whether it is marked switched. */
const cards = (page: Page) =>
  weather(page)
    .locator(".model-card")
    .evaluateAll((nodes) =>
      nodes.map((node) => ({
        id: node.getAttribute("data-testid")?.replace(/^model-card-/, "") ?? "",
        model: node.getAttribute("data-model") ?? "",
        color: (node.getAttribute("data-chain-color") ?? "").toLowerCase(),
        switched: node.getAttribute("data-switched") === "true",
      })),
    );
const cardIds = async (page: Page) => (await cards(page)).map((entry) => entry.id);
/** The values of the weather chain's boundaries (hours). */
const boundaries = (page: Page) =>
  weather(page)
    .getByRole("slider")
    .evaluateAll((nodes) => nodes.map((node) => Number(node.getAttribute("aria-valuenow"))));

/** Header fill per model name as the chart drew it. */
async function headerFills(page: Page): Promise<Record<string, string>> {
  const all = await chart(page)
    .locator('[data-testid="model-label-segment"]')
    .evaluateAll((nodes) =>
      nodes.map((node) => [
        node.getAttribute("data-model") ?? "",
        node.querySelector('[data-testid="model-header-shape"]')?.getAttribute("fill")?.toLowerCase() ?? "",
      ]),
    );
  return Object.fromEntries(all);
}

/** Starts at Innsbruck with the given favourites, both chain cards, the model headers and model switching on. */
async function open(page: Page, favorites: unknown[] = []) {
  await page.addInitScript(
    ({ place, favorites }) => {
      window.localStorage.setItem("graupel.showWeatherChain", "true");
      window.localStorage.setItem("graupel.showCloudChain", "true");
      window.localStorage.setItem("graupel.modelHeaders", "true");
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
  await expect(chart(page)).toBeVisible();
  await expect(weather(page).locator(".model-card").first()).toBeVisible();
  await expect.poll(() => cardIds(page)).toEqual(AUTO_CHAIN);
  await expect(page.getByTestId("forecast-loading")).toHaveCount(0);
}

/** Switches the weather chain model `id` to `model`: details from its card, else from its header, then the dialog. */
async function switchTo(page: Page, id: string, model: string) {
  const fromCard = card(page, id).getByRole("button", { name: /^Details for / });
  if ((await fromCard.count()) > 0) {
    await fromCard.click();
  } else {
    const name = (await card(page, id).getAttribute("data-model"))!;
    await meteogram(page)
      .getByTestId("model-header-info-button")
      .and(page.getByRole("button", { name: `Details for ${name}` }))
      .click();
  }
  await page.getByTestId("model-switch-button").click();
  const dialog = page.getByTestId("model-switch-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("model-switch-select").selectOption(model);
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("forecast-loading")).toHaveCount(0);
}

/** The phone's menu entries from the top: "—" for a divider, else the text. */
const menuEntries = (page: Page) =>
  menuPanel(page)
    .locator(":scope > *")
    .evaluateAll((nodes) => nodes.map((node) => (node.tagName === "HR" ? "—" : (node.textContent ?? "").trim())));

/**
 * Whether "reset models" is offered: on a phone in its menu (opened and closed again here), as the last group after a
 * divider below privacy; elsewhere the button, which a phone never has.
 */
async function expectReset(page: Page, deviceClass: DeviceClass, shown: boolean) {
  if (deviceClass === "phone") {
    await expect(resetButton(page)).toHaveCount(0);
    await menuButton(page).click();
    await expect(menuPanel(page)).toBeVisible();
    const entries = await menuEntries(page);
    if (shown) expect(entries.slice(-4)).toEqual(["Legal notice", "Privacy", "—", RESET]);
    else expect(entries.at(-1)).toBe("Privacy");
    await page.keyboard.press("Escape");
    await expect(menuPanel(page)).toBeHidden();
    return;
  }
  if (shown) await expect(resetButton(page)).toBeVisible();
  else await expect(resetButton(page)).toHaveCount(0);
}

/** Resets the models: on a phone from its menu, which closes, elsewhere with the button. */
async function reset(page: Page, deviceClass: DeviceClass) {
  if (deviceClass === "phone") {
    await menuButton(page).click();
    await menuPanel(page).getByRole("button", { name: RESET }).click();
    await expect(menuPanel(page)).toBeHidden();
  } else {
    await resetButton(page).click();
  }
  await expect(page.getByTestId("forecast-loading")).toHaveCount(0);
}

/** No orange: no card marked switched, every header in its card's colour (REQ-934). */
async function expectNoOrange(page: Page) {
  await expect
    .poll(async () => {
      const list = await cards(page);
      const fills = await headerFills(page);
      return list.map((entry) => ({ id: entry.id, switched: entry.switched, header: fills[entry.model] === entry.color }));
    })
    .toEqual(AUTO_CHAIN.map((id) => ({ id, switched: false, header: true })));
}

test.describe("reset models (REQ-959, REQ-973)", () => {
  test("none for the auto chain; after a switch it is there and the star of that favourite lit; a reset gives the first visit's chain", async ({
    page,
    deviceClass,
  }, testInfo) => {
    await open(page, [INNSBRUCK_AROME]);
    const first = { ids: await cardIds(page), boundaries: await boundaries(page) };
    await expectNoOrange(page);
    await expectReset(page, deviceClass, false);
    await expect(addStar(page)).toHaveAttribute("aria-pressed", "false");

    await switchTo(page, CLAEF, AROME);
    await expect.poll(() => cardIds(page)).toEqual(AROME_CHAIN);
    await expect(removeStar(page)).toHaveAttribute("aria-pressed", "true");
    await expectReset(page, deviceClass, true);
    await page.screenshot({ path: testInfo.outputPath(`reset-models-${testInfo.project.name}.png`) });

    await reset(page, deviceClass);
    await expect.poll(() => cardIds(page)).toEqual(first.ids);
    await expect.poll(() => boundaries(page)).toEqual(first.boundaries);
    await expectNoOrange(page);
    await expect(addStar(page)).toHaveAttribute("aria-pressed", "false");
    await expectReset(page, deviceClass, false);
    // The favourite with AROME stays stored.
    expect(
      await page.evaluate(() => JSON.parse(window.localStorage.getItem("graupel.favorites") ?? "null") as unknown),
    ).toEqual([INNSBRUCK_AROME]);
  });

  test("its symbol is the chain link with the cross over the lower right corner (REQ-974)", async ({
    page,
    deviceClass,
  }, testInfo) => {
    await open(page, [INNSBRUCK_AROME]);
    await switchTo(page, CLAEF, AROME);
    await expect.poll(() => cardIds(page)).toEqual(AROME_CHAIN);
    let control;
    if (deviceClass === "phone") {
      await menuButton(page).click();
      control = menuPanel(page).getByRole("button", { name: RESET });
    } else {
      control = resetButton(page);
    }
    await expect(control).toBeVisible();
    const symbol = await control.locator("svg").evaluate((svg) => {
      const mask = svg.querySelector("mask");
      const link = svg.querySelector("g.icon__link");
      return {
        link: [...svg.querySelectorAll("g.icon__link path")].map((p) => p.getAttribute("d")),
        cross: svg.querySelector("path.icon__cross")?.getAttribute("d"),
        masked: !!mask && link?.getAttribute("mask") === `url(#${mask.id})`,
        maskUnique: !!mask && document.querySelectorAll(`[id="${mask.id}"]`).length === 1,
        circles: svg.querySelectorAll("circle").length,
        visible: svg.getBoundingClientRect().width > 0,
      };
    });
    expect(symbol).toEqual({
      link: [
        "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71",
        "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
      ],
      cross: "M17.3 17.3l4.4 4.4M21.7 17.3l-4.4 4.4",
      masked: true,
      maskUnique: true,
      circles: 1,
      visible: true,
    });
    await control.locator("svg").screenshot({ path: testInfo.outputPath(`reset-icon-${testInfo.project.name}.png`) });
  });

  test("after a moved boundary it is there; a reset puts the boundary back", async ({ page, deviceClass }) => {
    await open(page);
    const first = await boundaries(page);
    const slider = weather(page).getByRole("slider").first();
    await slider.focus();
    await page.keyboard.press("Shift+ArrowLeft");
    await expect(slider).toHaveAttribute("aria-valuenow", String(first[0]! - 12));
    await expectReset(page, deviceClass, true);

    await reset(page, deviceClass);
    await expect.poll(() => boundaries(page)).toEqual(first);
    await expect.poll(() => cardIds(page)).toEqual(AUTO_CHAIN);
    await expectReset(page, deviceClass, false);
  });

  test("a favourite with the auto chain lights up after the reset", async ({ page, deviceClass }) => {
    await open(page, [{ ...INNSBRUCK, elevationChecked: true }, INNSBRUCK_AROME]);
    await switchTo(page, CLAEF, AROME);
    await expect(removeStar(page)).toHaveAttribute("aria-pressed", "true");
    await reset(page, deviceClass);
    await expect.poll(() => cardIds(page)).toEqual(AUTO_CHAIN);
    await expect(removeStar(page)).toHaveAttribute("aria-pressed", "true");
  });
});

/** Edges of the card, the plot, the copy and reset buttons and the labels left of the plot, in CSS px. */
const measure = (page: Page, copy: string) =>
  page.evaluate((copyName) => {
    const box = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    };
    const card = document.querySelector('[data-testid="meteogram-card"]')!;
    const svg = document.querySelector<SVGSVGElement>('[data-region="meteogram"] svg.meteogram-svg-integrated')!;
    const plot = box(svg.querySelector(".temperature-plot-area")!);
    const copyButton = document.querySelector(`[data-testid="meteogram-tools"] [aria-label="${copyName}"]`)!;
    const reset = box(document.querySelector('[data-testid="meteogram-reset-models"]')!);
    const left = [...svg.querySelectorAll("text")]
      .map((text) => box(text))
      .filter((rect) => rect.right <= plot.left && rect.right > rect.left);
    return { card: box(card), plot, copy: box(copyButton), reset, left };
  }, copy);

test.describe("desktop: the button left of the plot (REQ-959, REQ-613)", () => {
  onlyIn("desktop", "the desktop's button in the room left of the plot");

  test("only a symbol with a tooltip, level with the copy button, in the left room, clear of the left labels", async ({
    page,
  }, testInfo) => {
    await open(page);
    await switchTo(page, CLAEF, AROME);
    const button = resetButton(page);
    await expect(button).toBeVisible();
    await expect(page.getByTestId("meteogram-card")).toHaveClass(/meteogram-card--tools-over/);
    // Only a symbol, named by its tooltip.
    await expect(button).toHaveAttribute("title", RESET);
    await expect(button).toHaveAttribute("aria-label", RESET);
    await expect(button).toHaveText("");
    await expect(button.locator("svg")).toHaveCount(1);

    const room = await measure(page, COPY);
    // Level with the copy button on the right.
    expect(Math.abs(room.reset.top - room.copy.top)).toBeLessThanOrEqual(1);
    // In the room left of the plot, inside the card's content.
    expect(room.reset.left).toBeGreaterThanOrEqual(room.card.left + 1 + 16 - 1);
    expect(room.reset.right).toBeLessThanOrEqual(room.plot.left);
    // The rooms left and right of the plot stay as wide (REQ-613).
    expect(Math.abs(room.plot.left - room.card.left - (room.card.right - room.plot.right))).toBeLessThanOrEqual(2);
    // No left label under the button.
    expect(room.left.length).toBeGreaterThan(0);
    for (const label of room.left) {
      const apart =
        label.right <= room.reset.left ||
        label.left >= room.reset.right ||
        label.bottom <= room.reset.top ||
        label.top >= room.reset.bottom;
      expect(apart, JSON.stringify({ label, reset: room.reset })).toBe(true);
    }
    await page.screenshot({ path: testInfo.outputPath("reset-models-desktop-card.png") });
  });

  test("where the chart scrolls sideways the button stands left of it, level with the column", async ({ page }) => {
    await page.setViewportSize({ width: 680, height: 900 });
    await open(page);
    await switchTo(page, CLAEF, AROME);
    await expect(page.getByTestId("meteogram-card")).not.toHaveClass(/meteogram-card--tools-over/);
    const button = (await resetButton(page).boundingBox())!;
    const scroll = (await page.getByTestId("meteogram-scroll").boundingBox())!;
    const copy = (await page.getByTestId("meteogram-tools").getByRole("button", { name: COPY }).boundingBox())!;
    expect(button.x + button.width).toBeLessThanOrEqual(scroll.x);
    expect(Math.abs(button.y - copy.y)).toBeLessThanOrEqual(1);
  });
});

test.describe("tablet: the last button of the footer's row (REQ-973)", () => {
  onlyIn("tablet", "the tablet's footer row with copy, share and full screen");

  /** The buttons of the footer's row, by test id. */
  const footerButtons = (slot: Locator) =>
    slot.locator("button").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-testid")));

  test("after full screen, only a symbol with a tooltip; with the phone's place row its menu has no entry", async ({
    page,
  }) => {
    await open(page);
    const slot = page.getByTestId("footer-slot");
    expect(await footerButtons(slot)).toEqual(["meteogram-copy", "meteogram-save", "meteogram-fullscreen-open"]);

    await switchTo(page, CLAEF, AROME);
    expect(await footerButtons(slot)).toEqual([
      "meteogram-copy",
      "meteogram-save",
      "meteogram-fullscreen-open",
      "meteogram-reset-models",
    ]);
    const button = slot.getByTestId("meteogram-reset-models");
    await expect(button).toHaveAttribute("title", RESET);
    await expect(button).toHaveAttribute("aria-label", RESET);
    await expect(button).toHaveText("");
    // The desktop's header bar beside the place row: no menu at all.
    await expect(page.getByTestId("phone-menu")).toHaveCount(0);

    // Buttons wider than the row has room for: the phone's place row with its menu (REQ-731), without the entry.
    await page.addStyleTag({ content: ".header__language .header__select { min-width: 90rem; }" });
    await expect(menuButton(page)).toBeVisible();
    await menuButton(page).click();
    await expect(menuPanel(page)).toBeVisible();
    expect((await menuEntries(page)).at(-1)).toBe("Privacy");
    await expect(menuPanel(page).getByRole("button", { name: RESET })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(button).toBeVisible();

    // The button resets, then goes.
    await button.click();
    await expect.poll(() => cardIds(page)).toEqual(AUTO_CHAIN);
    await expectNoOrange(page);
    expect(await footerButtons(slot)).toEqual(["meteogram-copy", "meteogram-save", "meteogram-fullscreen-open"]);
  });
});
