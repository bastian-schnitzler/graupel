// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Switched models in orange (REQ-934): after a switch the card and the meteogram's model header of the switched model
 * are orange, the other models keep their blue; back to the auto model everything is blue again. In light and dark
 * mode, with a reference image of the weather chain and of the headers each; on the desktop the copied picture shows
 * the orange header too. A place change keeps the switched model and its orange; a place outside its domain is the auto
 * chain, all blue (REQ-935). The forecast is the fake Open-Meteo; the model data is the page's own. The model headers
 * are on, so on a phone and a tablet the info buttons, and with them the switch button, stand in the headers (REQ-820).
 */
import { expect, test, type Page } from "./fixtures.ts";
import { fakeForecast } from "./openMeteo.ts";

const APP = "http://localhost:4175/";
/** Fixed time: Wednesday, 2 December 2026, 9:00 UTC. */
const FIXED_NOW = Date.UTC(2026, 11, 2, 9);
const INNSBRUCK = { name: "Innsbruck", lat: 47.2692, lon: 11.4041, elevation: 574 };
const GEOCODING = [
  { name: "München", latitude: 48.1374, longitude: 11.5755, elevation: 519, admin1: "Bavaria", country: "Germany" },
  { name: "Tokio", latitude: 35.6762, longitude: 139.6503, elevation: 40, admin1: "Tokyo", country: "Japan" },
];
const CLAEF = "geosphere_claef_austria";
const AROME = "meteofrance_arome_france";
/** The meteogram core's own header oranges (light, dark). */
const CORE_ORANGE = ["#f59e0b", "#d97706"];
const COPY = "Copy the meteogram as a picture";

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

/** Hue of a `#rrggbb` colour in degrees. */
function hue(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h * 60;
}
const isOrange = (hex: string) => /^#[0-9a-f]{6}$/i.test(hex) && hue(hex) >= 10 && hue(hex) <= 35;
const isBlue = (hex: string) => /^#[0-9a-f]{6}$/i.test(hex) && hue(hex) >= 200 && hue(hex) <= 230;

const chainRegion = (page: Page) => page.locator('[data-region="model-chain"]');
const weather = (page: Page) => chainRegion(page).getByRole("group", { name: "Weather chain" });
const card = (page: Page, id: string) => page.getByTestId(`model-card-${id}`);
const meteogram = (page: Page) => page.locator('[data-region="meteogram"]');
const chart = (page: Page) => meteogram(page).locator("svg.meteogram-svg-integrated");
const shapes = (page: Page) => chart(page).locator('[data-testid="model-header-shape"]');
const details = (page: Page) => page.getByTestId("model-info-popover");
const switchDialog = (page: Page) => page.getByTestId("model-switch-dialog");

interface Colored {
  id: string;
  model: string;
  color: string;
  switched: boolean;
}

/** The weather chain's cards in order: catalogue id, name, colour and whether it is marked switched. */
const cards = (page: Page): Promise<Colored[]> =>
  weather(page)
    .locator(".model-card")
    .evaluateAll((nodes) =>
      nodes.map((node) => ({
        id: node.getAttribute("data-testid")?.replace(/^model-card-/, "") ?? "",
        model: node.getAttribute("data-model") ?? "",
        color: node.getAttribute("data-chain-color") ?? "",
        switched: node.getAttribute("data-switched") === "true",
      })),
    );

/** Header fill per model name as the chart drew it (one entry per model). */
async function headers(page: Page): Promise<Record<string, string>> {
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

/**
 * Cards and headers: `orange` lists the ids that are switched, every other model of the weather chain is blue; each
 * header has the colour of its card and none is the meteogram's own orange.
 */
async function expectColors(page: Page, orange: string[], step: string) {
  await expect
    .poll(async () => {
      const list = await cards(page);
      const drawn = await headers(page);
      return list.map((entry) => {
        const want = orange.includes(entry.id);
        const header = drawn[entry.model] ?? "";
        return {
          id: entry.id,
          card: want ? isOrange(entry.color) && entry.switched : isBlue(entry.color) && !entry.switched,
          header: header === entry.color.toLowerCase() && !CORE_ORANGE.includes(header),
        };
      });
    }, { message: step })
    .toEqual((await cards(page)).map((entry) => ({ id: entry.id, card: true, header: true })));
}

async function open(page: Page) {
  await page.addInitScript((place) => {
    window.localStorage.setItem("graupel.showWeatherChain", "true");
    window.localStorage.setItem("graupel.showCloudChain", "true");
    window.localStorage.setItem("graupel.modelHeaders", "true");
    window.localStorage.setItem("graupel.modelSwitch", "true");
    if (window.localStorage.getItem("graupel.lastPlace") === null) {
      window.localStorage.setItem("graupel.lastPlace", JSON.stringify(place));
    }
  }, INNSBRUCK);
  await page.goto(APP);
  await expect(chart(page)).toBeVisible();
  await expect(page.getByTestId("forecast-loading")).toHaveCount(0);
  await expect(shapes(page).first()).toBeVisible();
  await expect(weather(page).locator(".model-card").first()).toBeVisible();
}

/** Opens the details of the weather chain model `id`: from its card, else (headers on a phone or tablet) its header. */
async function openDetails(page: Page, id: string) {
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
  await expect(details(page)).toBeVisible();
}

/** Switches the weather chain model `id` to `model` in the switch dialog. */
async function switchTo(page: Page, id: string, model: string) {
  await openDetails(page, id);
  await page.getByTestId("model-switch-button").click();
  const dialog = switchDialog(page);
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("model-switch-select").selectOption(model);
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(switchDialog(page)).toHaveCount(0);
  await expect(page.getByTestId("forecast-loading")).toHaveCount(0);
  await page.mouse.move(1, 1);
}

async function search(page: Page, name: string) {
  const input = page.locator('[data-region="location"]').getByRole("combobox");
  await input.fill(name.slice(0, 4));
  await page.locator('[data-region="location"]').getByRole("option", { name: new RegExp(name) }).click();
  await expect(input).toHaveValue(name);
}

/** The band of the model headers on the screen, within the visible part of the chart. */
async function headerBand(page: Page) {
  const first = (await shapes(page).first().boundingBox())!;
  const scroll = (await page.getByTestId("meteogram-scroll").boundingBox())!;
  const viewport = page.viewportSize()!;
  const x = Math.max(scroll.x, 0);
  const width = Math.min(scroll.x + scroll.width, viewport.width) - x;
  return { x: Math.ceil(x), y: Math.floor(first.y), width: Math.floor(width), height: Math.ceil(first.height) };
}

/** Pixels of the copied picture whose colour lies within 6 per channel of `hex`. */
function copiedPixels(page: Page, hex: string) {
  return page.evaluate(async (color) => {
    const target = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
    const items = await navigator.clipboard.read();
    const item = items.find((entry) => entry.types.includes("image/png"));
    if (!item) return -1;
    const image = await createImageBitmap(await item.getType("image/png"));
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (target.every((value, channel) => Math.abs(pixels[i + channel]! - value) <= 6)) count += 1;
    }
    return count;
  }, hex);
}

async function copy(page: Page) {
  await page.evaluate(() => navigator.clipboard.writeText(""));
  const button = page.getByTestId("meteogram-card").getByRole("button", { name: COPY });
  await button.click();
  await expect(page.getByTestId("meteogram-card").getByRole("status").filter({ hasText: "Meteogram copied" })).toBeVisible();
}

for (const theme of ["light", "dark"] as const) {
  test.describe(`${theme} mode`, () => {
    test.use({ colorScheme: theme });

    test("a switched model is orange in its card and header, the others blue; back to auto all blue (REQ-934)", async ({
      page,
      context,
    }, testInfo) => {
      const desktop = testInfo.project.name === "desktop";
      if (desktop) await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: APP });
      await open(page);
      expect((await cards(page)).map((entry) => entry.id)).toEqual([CLAEF, "icon_eu", "ecmwf_ifs"]);
      await expectColors(page, [], "auto chain");

      await switchTo(page, CLAEF, AROME);
      await expect.poll(async () => (await cards(page)).map((entry) => entry.id)).toEqual([AROME, "icon_eu", "ecmwf_ifs"]);
      await expectColors(page, [AROME], "AROME switched");
      await expect(weather(page)).toHaveScreenshot(`switched-chain-${testInfo.project.name}-${theme}.png`, {
        maxDiffPixelRatio: 0.01,
      });
      await expect(page).toHaveScreenshot(`switched-headers-${testInfo.project.name}-${theme}.png`, {
        clip: await headerBand(page),
        maxDiffPixelRatio: 0.01,
      });
      await page.screenshot({
        path: testInfo.outputPath(`switched-${testInfo.project.name}-${theme}.png`),
        fullPage: true,
      });

      // The copied picture draws the header in the same orange.
      const orange = (await cards(page))[0]!.color;
      if (desktop) {
        await copy(page);
        expect(await copiedPixels(page, orange)).toBeGreaterThan(200);
      }

      // Back to the auto model: everything blue, and the copied picture has no orange header.
      await switchTo(page, AROME, CLAEF);
      await expect.poll(async () => (await cards(page)).map((entry) => entry.id)).toEqual([CLAEF, "icon_eu", "ecmwf_ifs"]);
      await expectColors(page, [], "back to auto");
      if (desktop) {
        await copy(page);
        expect(await copiedPixels(page, orange)).toBeLessThan(20);
      }
    });
  });
}

test("a place change keeps the switched model in orange; outside its domain the auto chain, all blue (REQ-935)", async ({
  page,
}) => {
  await open(page);
  await switchTo(page, CLAEF, AROME);
  await expectColors(page, [AROME], "Innsbruck");

  forecasts.length = 0;
  await search(page, "München");
  await expect.poll(async () => (await cards(page)).map((entry) => entry.id)).toEqual([AROME, "icon_eu", "ecmwf_ifs"]);
  await expect
    .poll(() => forecasts.some((url) => new URL(url).searchParams.get("models") === AROME))
    .toBe(true);
  await expect(page.getByTestId("forecast-loading")).toHaveCount(0);
  await expectColors(page, [AROME], "München");

  await search(page, "Tokio");
  await expect.poll(async () => (await cards(page)).map((entry) => entry.id)).toEqual(["jma_msm", "ecmwf_ifs"]);
  await expect(page.getByTestId("forecast-loading")).toHaveCount(0);
  await expectColors(page, [], "Tokio");
});
