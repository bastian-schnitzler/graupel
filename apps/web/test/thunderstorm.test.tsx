// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Thunderstorms in the meteogram of the website (REQ-918, the core's REQ-924, rule of DEC-195): each field with a
 * thunderstorm shows exactly one symbol, Lucide's filled "zap" (the large bolt alone) or "cloud-lightning" (the bolt
 * with a cloud), the latter as soon as an hour in the field has precipitation (more than 0 mm) or a cloud cover of at
 * least 50 %. There is no hail cloud any more. The legend's entry "Thunderstorm" shows both symbols, as the chart draws
 * them, with its text in every language. The clock is fixed; the PNG export of the core is mocked (jsdom has no
 * canvas). The browser checks the symbols on screen and in the PNG export (e2e/thunderstorm.spec.ts).
 */
import { THUNDERSTORM_CLOUDY_PERCENT, THUNDERSTORM_CODES } from "@graupel/meteogram";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigProvider, DEFAULT_CONFIG } from "../src/config/index.ts";
import { NoticesProvider } from "../src/components/ErrorCards.tsx";
import { DialogsProvider } from "../src/dialogs/index.ts";
import { I18nProvider, LANGUAGES, translate, type Language } from "../src/i18n/index.ts";
import { MeteogramPanel } from "../src/regions/MeteogramPanel/index.ts";
import { THUNDERSTORM_SYMBOLS } from "../src/regions/MeteogramPanel/MeteogramLegend.tsx";
import {
  ChainProvider,
  DaySelectionProvider,
  ForecastProvider,
  LocationProvider,
  resetDisplaySettings,
  type ForecastLoader,
} from "../src/state/index.ts";
import { NARROW_PAGE_QUERY } from "../src/state/narrowPage.ts";
import { FIXTURE_NOW, FIXTURE_START, HOUR, forecastFixture } from "./forecastFixture.ts";

vi.mock("@graupel/meteogram/png", () => ({
  meteogramToPng: vi.fn(() => Promise.resolve(new Blob([], { type: "image/png" }))),
}));

/** The Lucide glyph of each symbol (REQ-924). */
const GLYPH = { bolt: "lucide-zap", cloud: "lucide-cloud-lightning" } as const;
/** The no-break space before the slash of the legend's text: the slash never starts a line. */
const NO_BREAK_SPACE = String.fromCharCode(0xa0);

/**
 * The thunderstorms of the fixture, by hour from its start, each with the symbol its field must show: dry and clear
 * (bolt), with rain in the storm's hour (cloud), with clouds of 80 % around the storm (cloud), dry and clear again
 * (bolt). All lie a day apart, so each falls in a field of its own.
 */
const STORMS = [
  { hour: 40, code: 95, symbol: "bolt" },
  { hour: 64, code: 96, symbol: "cloud" },
  { hour: 88, code: 99, symbol: "cloud" },
  { hour: 112, code: 96, symbol: "bolt" },
] as const;
/** Hours with clouds of 80 % (around the third storm); else 20 %. */
const CLOUDY_HOURS = [86, 87, 88, 89, 90];
/** The only hour with precipitation (the second storm). */
const RAIN_HOUR = 64;

const weatherCode = (hour: number) => STORMS.find((storm) => storm.hour === hour)?.code ?? 3;
const cloudCover = (hour: number) => (CLOUDY_HOURS.includes(hour) ? 80 : 20);
const precipitation = (hour: number) => (hour === RAIN_HOUR ? 0.4 : 0);
const hourOf = (time: number) => Math.round((time - Date.parse(FIXTURE_START)) / HOUR);

/** Symbol of a field from [start, end) after the rule of DEC-195, from the fixture's data. */
function expectedSymbol(start: number, end: number): "bolt" | "cloud" {
  for (let hour = Math.ceil((start - Date.parse(FIXTURE_START)) / HOUR); ; hour++) {
    const time = Date.parse(FIXTURE_START) + hour * HOUR;
    if (time >= end) return "bolt";
    if (precipitation(hour) > 0 || cloudCover(hour) >= THUNDERSTORM_CLOUDY_PERCENT) return "cloud";
  }
}

/** Most severe thunderstorm code in [start, end), from the fixture's data. */
function expectedCode(start: number, end: number): number {
  return Math.max(
    0,
    ...STORMS.filter(({ hour }) => {
      const time = Date.parse(FIXTURE_START) + hour * HOUR;
      return time >= start && time < end;
    }).map(({ code }) => code),
  );
}

/** matchMedia stand-in: only the narrow-page query matches, while `narrow` is set (the legend is a card). */
function stubNarrowPage(narrow: boolean) {
  vi.stubGlobal(
    "matchMedia",
    (query: string) =>
      ({
        matches: narrow && query === NARROW_PAGE_QUERY,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  );
}

/** The meteogram of the thunderstorm fixture (or with other weather codes), in `language`. */
async function renderStorms(language: Language = "en", codes: (hour: number) => number = weatherCode) {
  const loader = vi.fn<ForecastLoader>(async () =>
    forecastFixture({ weatherCode: codes, cloudCover, precipitation }),
  );
  render(
    <ConfigProvider config={DEFAULT_CONFIG}>
      <I18nProvider languages={[language]} fallbackLanguage={language} browserLanguages={[]}>
        <NoticesProvider>
          <DialogsProvider>
            <LocationProvider>
              <ChainProvider>
                <ForecastProvider loader={loader}>
                  <DaySelectionProvider>
                    <MeteogramPanel />
                  </DaySelectionProvider>
                </ForecastProvider>
              </ChainProvider>
            </LocationProvider>
          </DialogsProvider>
        </NoticesProvider>
      </I18nProvider>
    </ConfigProvider>,
  );
  await screen.findByTestId("meteogram-attribution");
}

/** The thunderstorm icons of the chart (not those of the legend). */
const chartIcons = () => [...document.querySelectorAll<SVGGElement>('[data-testid="thunderstorm-icon"]')];
const LEGEND_ENTRY = '[data-testid="meteogram-legend"] li[data-key="thunderstorm"]';

beforeEach(() => {
  window.localStorage.clear();
  resetDisplaySettings();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse(FIXTURE_NOW));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.localStorage.clear();
  resetDisplaySettings();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("thunderstorm symbols in the meteogram (REQ-918, DEC-195)", () => {
  it("shows exactly one symbol per field, after the rule of DEC-195, and no hail cloud", async () => {
    await renderStorms();
    await waitFor(() => expect(chartIcons().length).toBeGreaterThan(0));
    const icons = chartIcons();
    const fields = icons.map((icon) => {
      const start = Date.parse(icon.getAttribute("data-interval-start") ?? "");
      const end = Date.parse(icon.getAttribute("data-interval-end") ?? "");
      return { icon, start, end, symbol: icon.getAttribute("data-thunderstorm-symbol") };
    });
    // Each storm in exactly one field; no field without a storm.
    expect(fields).toHaveLength(STORMS.length);
    for (const { hour } of STORMS) {
      const time = Date.parse(FIXTURE_START) + hour * HOUR;
      expect(fields.filter(({ start, end }) => time >= start && time < end), `hour ${hour}`).toHaveLength(1);
    }
    for (const { icon, start, end, symbol } of fields) {
      const label = `field from hour ${hourOf(start)} to ${hourOf(end)}`;
      expect(symbol, label).toBe(expectedSymbol(start, end));
      expect(Number(icon.getAttribute("data-weather-code")), label).toBe(expectedCode(start, end));
      expect(THUNDERSTORM_CODES).toContain(Number(icon.getAttribute("data-weather-code")));
      // Exactly one glyph: the round field and the one Lucide icon of its symbol.
      const glyphs = icon.querySelectorAll("svg.lucide");
      expect(glyphs, label).toHaveLength(1);
      expect(glyphs[0]!.classList.contains(GLYPH[symbol as "bolt" | "cloud"]), label).toBe(true);
      expect(icon.querySelectorAll("circle"), label).toHaveLength(1);
    }
    // The storms' fields show the symbols the fixture means, both kinds.
    for (const storm of STORMS) {
      const time = Date.parse(FIXTURE_START) + storm.hour * HOUR;
      const field = fields.find(({ start, end }) => time >= start && time < end);
      expect(field?.symbol, `hour ${storm.hour}`).toBe(storm.symbol);
    }
    expect(new Set(fields.map(({ symbol }) => symbol))).toEqual(new Set(["bolt", "cloud"]));
    // No hail cloud anywhere in the chart.
    const chart = icons[0]!.ownerSVGElement!;
    expect(chart.querySelector(".lucide-cloud-hail")).toBeNull();
    expect(chart.outerHTML).not.toContain("cloud-hail");
  });

  it("draws no thunderstorm symbol and no legend entry without a thunderstorm code", async () => {
    stubNarrowPage(true);
    await renderStorms("en", () => 61);
    await waitFor(() =>
      expect(document.querySelector('[data-testid="meteogram-legend"] li[data-key="temperature"]')).not.toBeNull(),
    );
    expect(chartIcons()).toEqual([]);
    expect(document.querySelector(LEGEND_ENTRY)).toBeNull();
  });
});

describe("legend entry “Thunderstorm” (REQ-918)", () => {
  it("shows both symbols, as the chart draws them, with its text in every language", async () => {
    stubNarrowPage(true);
    expect(THUNDERSTORM_SYMBOLS).toEqual(["bolt", "cloud"]);
    for (const language of LANGUAGES) {
      await renderStorms(language);
      await waitFor(() => expect(document.querySelector(LEGEND_ENTRY)).not.toBeNull());
      const item = document.querySelector<HTMLLIElement>(LEGEND_ENTRY)!;
      const symbols = [...item.querySelectorAll<SVGGElement>("g[data-thunderstorm-symbol]")];
      expect(symbols.map((symbol) => symbol.dataset.thunderstormSymbol), language).toEqual([...THUNDERSTORM_SYMBOLS]);
      const chartIcon = (symbol: string) =>
        chartIcons().find((icon) => icon.getAttribute("data-thunderstorm-symbol") === symbol)!;
      for (const swatch of symbols) {
        const symbol = swatch.dataset.thunderstormSymbol as "bolt" | "cloud";
        const label = `${language} ${symbol}`;
        // The round field and the one glyph of the chart's icon, in its colours.
        expect(swatch.querySelectorAll("circle"), label).toHaveLength(1);
        const glyphs = swatch.querySelectorAll("svg.lucide");
        expect(glyphs, label).toHaveLength(1);
        expect(glyphs[0]!.classList.contains(GLYPH[symbol]), label).toBe(true);
        const drawn = chartIcon(symbol);
        const circle = swatch.querySelector("circle")!;
        const drawnCircle = drawn.querySelector("circle")!;
        const drawnGlyph = drawn.querySelector("svg.lucide")!;
        expect(circle.getAttribute("fill"), label).toBe(drawnCircle.getAttribute("fill"));
        expect(circle.getAttribute("stroke"), label).toBe(drawnCircle.getAttribute("stroke"));
        expect(glyphs[0]!.innerHTML, label).toBe(drawnGlyph.innerHTML);
        expect(glyphs[0]!.getAttribute("stroke"), label).toBe(drawnGlyph.getAttribute("stroke"));
        expect(glyphs[0]!.getAttribute("fill"), label).toBe(drawnGlyph.getAttribute("fill"));
      }
      expect(item.innerHTML).not.toContain("cloud-hail");
      // Its text names both symbols, in the page's language; a no-break space keeps the slash off a line's start.
      const text = translate(language, "meteogram.legend.thunderstorm");
      expect(text.split(`${NO_BREAK_SPACE}/ `), language).toHaveLength(2);
      expect(text.split("/"), language).toHaveLength(2);
      expect(item.querySelector("span")?.textContent, language).toBe(text);
      cleanup();
    }
  });
});
