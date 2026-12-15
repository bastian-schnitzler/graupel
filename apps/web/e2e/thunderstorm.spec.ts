// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Thunderstorm symbols in every device class (REQ-918, the core's REQ-924, rule of DEC-195), with thunderstorm data
 * from the fake Open-Meteo and a fixed clock: each field with a thunderstorm shows exactly one symbol, Lucide's filled
 * "zap" (the large bolt alone) or "cloud-lightning" (the bolt with a cloud), the latter as soon as an hour in the field
 * has precipitation or a cloud cover of at least 50 %. No hail cloud. Both kinds at the expected hours, on the page, in
 * the full-screen view and in the picture the copy button exports; the legend shows both symbols with its text.
 * Reference picture of the symbol row on the desktop.
 */
import { expect, test, type Locator, type Page } from "./fixtures.ts";
import { fakeForecast } from "./openMeteo.ts";

const APP = "http://localhost:4175/";
const HOUR_MS = 3_600_000;
/** Fixed time: Tuesday, 14 July 2026, 06:00 UTC. */
const FIXED_NOW = Date.UTC(2026, 6, 14, 6);
const COPY = "Copy the meteogram as a picture";
const FULLSCREEN = "Show the meteogram full screen";
/** The soft hyphen: where a long word of the legend may break (REQ-866). */
const SOFT_HYPHEN = String.fromCharCode(0xad);
/** The no-break space before the slash of the legend's text: the slash never starts a line. */
const NO_BREAK_SPACE = String.fromCharCode(0xa0);

type StormSymbol = "bolt" | "cloud";

/**
 * The thunderstorms (UTC), each on a day of its own, with the symbol its field must show: yesterday evening with clouds
 * of 60 % around it (cloud), today dry and clear (bolt), tomorrow with rain in its hour (cloud), the day after at night
 * dry and clear (bolt).
 */
const STORMS: { time: number; code: number; symbol: StormSymbol }[] = [
  { time: Date.UTC(2026, 6, 13, 18), code: 95, symbol: "cloud" },
  { time: Date.UTC(2026, 6, 14, 13), code: 95, symbol: "bolt" },
  { time: Date.UTC(2026, 6, 15, 15), code: 99, symbol: "cloud" },
  { time: Date.UTC(2026, 6, 16, 3), code: 96, symbol: "bolt" },
];
/** Hours with clouds of 60 % (around the first storm); else at most 35 %. */
const CLOUDY = [Date.UTC(2026, 6, 13, 17), Date.UTC(2026, 6, 13, 18), Date.UTC(2026, 6, 13, 19)];
/** The only hour with precipitation (the third storm). */
const RAIN = Date.UTC(2026, 6, 15, 15);
/** The Lucide glyph of each symbol (REQ-924). */
const GLYPH: Record<StormSymbol, string> = { bolt: "lucide-zap", cloud: "lucide-cloud-lightning" };

const cloudCover = (time: number) => (CLOUDY.includes(time) ? 60 : Math.round(20 + 15 * Math.sin(time / HOUR_MS / 5)));
const precipitation = (time: number) => (time === RAIN ? 2.4 : 0);

/** The weather of these tests by variable and hour: the storms, their clouds and rain, else dry and fair. */
function storms(variable: string, time: number): number | undefined {
  if (variable === "weather_code") return STORMS.find((storm) => storm.time === time)?.code ?? 2;
  if (variable === "cloud_cover") return cloudCover(time);
  if (["precipitation", "rain", "showers"].includes(variable)) return precipitation(time);
  if (variable === "snowfall") return 0;
  return undefined;
}

/** Symbol of a field from [start, end) after the rule of DEC-195, from the data of these tests. */
function expectedSymbol(start: number, end: number): StormSymbol {
  for (let time = Math.ceil(start / HOUR_MS) * HOUR_MS; time < end; time += HOUR_MS) {
    if (precipitation(time) > 0 || cloudCover(time) >= 50) return "cloud";
  }
  return "bolt";
}

let errors: string[] = [];

test.use({ timezoneId: "UTC", locale: "en-GB" });

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.clock.setFixedTime(FIXED_NOW);
  // Registered after the shared fake, so it answers first.
  await page.route("https://api.open-meteo.com/v1/forecast**", (route) =>
    fakeForecast(route, { now: FIXED_NOW, at: storms }),
  );
  // The SVG of every exported picture.
  await page.addInitScript(() => {
    const pictures: string[] = [];
    Object.assign(window, { __pictures: pictures });
    const serialize = XMLSerializer.prototype.serializeToString;
    XMLSerializer.prototype.serializeToString = function (this: XMLSerializer, node: Node) {
      const markup = serialize.call(this, node);
      if (markup.startsWith("<svg")) pictures.push(markup);
      return markup;
    };
  });
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

const embedded = (page: Page) => page.getByTestId("meteogram-scroll").locator("svg.meteogram-svg-integrated");

async function open(page: Page) {
  await page.goto(APP);
  await expect(embedded(page)).toBeVisible();
  await expect(embedded(page).getByTestId("thunderstorm-icon").first()).toBeAttached();
}

/** A thunderstorm field as drawn: its interval, symbol, code and the classes of its glyphs. */
interface Field {
  start: number;
  end: number;
  symbol: string | null;
  code: number;
  glyphs: string[];
  circles: number;
}

/** The thunderstorm fields of the chart (or of a picture's SVG) under `root`. */
function readFields(root: ParentNode): Field[] {
  return [...root.querySelectorAll('[data-testid="thunderstorm-icon"]')].map((icon) => ({
    start: Date.parse(icon.getAttribute("data-interval-start") ?? ""),
    end: Date.parse(icon.getAttribute("data-interval-end") ?? ""),
    symbol: icon.getAttribute("data-thunderstorm-symbol"),
    code: Number(icon.getAttribute("data-weather-code")),
    glyphs: [...icon.querySelectorAll("svg")].map((glyph) => glyph.getAttribute("class") ?? ""),
    circles: icon.querySelectorAll("circle").length,
  }));
}

/**
 * Expects every storm in exactly one field with its symbol, no field without a storm, each field's symbol after
 * DEC-195 with exactly one glyph (no hail cloud), and both kinds.
 */
function expectFields(fields: Field[]) {
  expect(fields).toHaveLength(STORMS.length);
  for (const storm of STORMS) {
    const label = new Date(storm.time).toISOString();
    const within = fields.filter(({ start, end }) => storm.time >= start && storm.time < end);
    expect(within, label).toHaveLength(1);
    expect(within[0]!.symbol, label).toBe(storm.symbol);
    expect(within[0]!.code, label).toBe(storm.code);
  }
  for (const field of fields) {
    const label = `${new Date(field.start).toISOString()} – ${new Date(field.end).toISOString()}`;
    expect(field.symbol, label).toBe(expectedSymbol(field.start, field.end));
    expect(field.glyphs, label).toHaveLength(1);
    expect(field.glyphs[0]!.split(" "), label).toContain(GLYPH[field.symbol as StormSymbol]);
    expect(field.glyphs[0], label).not.toContain("cloud-hail");
    expect(field.circles, label).toBe(1);
  }
  expect(new Set(fields.map(({ symbol }) => symbol))).toEqual(new Set(["bolt", "cloud"]));
}

const fieldsOf = (svg: Locator) => svg.evaluate(readFields);

test("each thunderstorm field shows one symbol after DEC-195, both kinds at the expected hours (REQ-918)", async ({
  page,
  deviceClass,
}) => {
  await open(page);
  const svg = embedded(page);
  expectFields(await fieldsOf(svg));
  expect(await svg.locator(".lucide-cloud-hail").count()).toBe(0);
  // Both symbols are on screen in the chart: the bolt alone and the bolt with a cloud.
  for (const symbol of ["bolt", "cloud"] as const) {
    const icon = svg.locator(`[data-testid="thunderstorm-icon"][data-thunderstorm-symbol="${symbol}"]`).first();
    await icon.scrollIntoViewIfNeeded();
    await expect(icon.locator(`svg.${GLYPH[symbol]}`)).toBeVisible();
  }
  if (deviceClass === "desktop") {
    // The symbol row: the chart's width, as tall as the symbols with a little room.
    const chartBox = (await svg.boundingBox())!;
    const boxes = await svg
      .getByTestId("thunderstorm-icon")
      .evaluateAll((icons) => icons.map((icon) => icon.getBoundingClientRect().toJSON() as DOMRect));
    const top = Math.min(...boxes.map((box) => box.top));
    const bottom = Math.max(...boxes.map((box) => box.bottom));
    await page.addStyleTag({ content: '[data-testid="model-header-info-button"] { visibility: hidden !important }' });
    await expect(page).toHaveScreenshot("thunderstorm-symbol-row-desktop.png", {
      animations: "disabled",
      clip: { x: chartBox.x, y: top - 3, width: chartBox.width, height: bottom - top + 6 },
    });
  }
});

test("the legend shows both thunderstorm symbols with its text (REQ-918)", async ({ page }) => {
  await open(page);
  const item = page.getByTestId("meteogram-legend").locator('li[data-key="thunderstorm"]');
  await item.scrollIntoViewIfNeeded();
  await expect(item).toBeVisible();
  // Its text names both symbols (read without its soft hyphens, REQ-866).
  expect((await item.locator("span").textContent())?.replaceAll(SOFT_HYPHEN, "")).toBe(
    `Thunderstorm without${NO_BREAK_SPACE}/ with clouds`,
  );
  const symbols = item.locator("g[data-thunderstorm-symbol]");
  await expect(symbols).toHaveCount(2);
  expect(
    await symbols.evaluateAll((groups) => groups.map((group) => group.getAttribute("data-thunderstorm-symbol"))),
  ).toEqual(["bolt", "cloud"]);
  for (const symbol of ["bolt", "cloud"] as const) {
    const glyph = item.locator(`g[data-thunderstorm-symbol="${symbol}"] svg.${GLYPH[symbol]}`);
    await expect(glyph).toBeVisible();
  }
  // Side by side, within the swatch, without overlapping.
  const [bolt, cloud] = await symbols.evaluateAll((groups) =>
    groups.map((group) => group.getBoundingClientRect().toJSON() as DOMRect),
  );
  expect(bolt!.right).toBeLessThanOrEqual(cloud!.left + 0.5);
  expect(await item.innerHTML()).not.toContain("cloud-hail");
  await item.screenshot({ path: test.info().outputPath("legend-thunderstorm.png"), animations: "disabled" });
});

test("the full-screen view shows the same symbols (REQ-918)", async ({ page, deviceClass }) => {
  test.skip(deviceClass === "phone", "the phone opens the full-screen view by turning it (REQ-537), no button");
  await open(page);
  const opener = page.getByRole("button", { name: FULLSCREEN }).filter({ visible: true }).first();
  if (deviceClass === "desktop") await opener.click();
  else await opener.tap();
  const dialog = page.getByRole("dialog", { name: "Meteogram (full screen)" });
  const big = dialog.locator('svg.meteogram-svg-integrated[data-render-mode="fullscreen"]');
  await expect(big).toBeVisible();
  await expect(big.getByTestId("thunderstorm-icon").first()).toBeAttached();
  expectFields(await fieldsOf(big));
});

test("the copied picture contains the new thunderstorm symbols (REQ-918)", async ({ page, context, deviceClass }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: APP });
  await open(page);
  const copy = page.getByRole("button", { name: COPY }).filter({ visible: true }).first();
  if (deviceClass === "desktop") await copy.click();
  else await copy.tap();
  // Drawing the picture takes a while on a loaded machine.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __pictures: string[] }).__pictures.length), {
      timeout: 15_000,
    })
    .toBeGreaterThan(0);
  const markup = await page.evaluate(() => (window as unknown as { __pictures: string[] }).__pictures.at(-1)!);
  expect(markup).not.toContain("cloud-hail");
  // The picture's SVG, parsed into a hidden element of the page, read like the chart.
  await page.evaluate((source) => {
    const holder = document.createElement("div");
    holder.id = "exported-picture";
    holder.hidden = true;
    holder.append(new DOMParser().parseFromString(source, "image/svg+xml").documentElement);
    document.body.append(holder);
  }, markup);
  expectFields(await page.locator("#exported-picture").evaluate(readFields));
  await expect(page.getByText("Meteogram copied").filter({ visible: true })).toBeVisible({ timeout: 15_000 });
});
