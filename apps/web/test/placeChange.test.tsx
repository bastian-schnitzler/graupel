// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * A change of place on a phone (REQ-751, REQ-955): once the load takes longer than LOADING_DELAY_MS, the place field's
 * GPS symbol turns into a turning refresh symbol until the new place's forecast is there; no text, no card, no message
 * over the meteogram, the previous place's chart stands meanwhile. The first load and a reload keep the day slider's
 * box (REQ-737). On a PC the place field keeps its GPS symbol; the one display stands in the header row's slot
 * (REQ-955, HeaderStatusProvider; more in updatingMessage.test.tsx).
 */
import type { ForecastResult } from "@graupel/download";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NoticesProvider } from "../src/components/ErrorCards.tsx";
import { ConfigProvider, DEFAULT_CONFIG } from "../src/config/index.ts";
import { I18nProvider } from "../src/i18n/index.ts";
import { DaySlider } from "../src/regions/DaySlider/index.ts";
import { LocationPicker } from "../src/regions/LocationPicker/index.ts";
import { MeteogramPanel } from "../src/regions/MeteogramPanel/index.ts";
import { HeaderStatusProvider } from "../src/state/headerStatus.tsx";
import {
  ChainProvider,
  DaySelectionProvider,
  ForecastProvider,
  LOADING_DELAY_MS,
  LocationProvider,
  PHONE_QUERY,
  useForecast,
  useLocation,
  type ForecastLoader,
} from "../src/state/index.ts";
import { forecastFixture } from "./forecastFixture.ts";

const original = window.matchMedia;

afterEach(() => {
  cleanup();
  window.matchMedia = original;
  window.localStorage.clear();
  vi.restoreAllMocks();
});

/** matchMedia stand-in: only the phone query matches, and only with `phone`. */
function fakeDevice(phone: boolean) {
  window.matchMedia = ((query: string) =>
    ({
      media: query,
      matches: phone && query === PHONE_QUERY,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      onchange: null,
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList) as typeof window.matchMedia;
}

/** A loader whose loads stay pending until the test settles them. */
function pendingLoader() {
  const pending: ((result: ForecastResult) => void)[] = [];
  const loader = vi.fn<ForecastLoader>(() => new Promise<ForecastResult>((resolve) => pending.push(resolve)));
  return { loader, pending };
}

const INNSBRUCK = { name: "Innsbruck", lat: 47.2627, lon: 11.3945, elevation: 574 };

/** Chooses Innsbruck, as a search hit or a favourite would. */
function ChooseInnsbruck() {
  const { setLocation } = useLocation();
  return (
    <button type="button" onClick={() => setLocation(INNSBRUCK)}>
      Innsbruck
    </button>
  );
}

/** Loads the forecast anew, as the pull to refresh does (REQ-638). */
function Reload() {
  const { reload } = useForecast();
  return (
    <button type="button" onClick={reload}>
      Reload
    </button>
  );
}

function renderPage(loader: ForecastLoader) {
  return render(
    <ConfigProvider config={DEFAULT_CONFIG}>
      <I18nProvider languages={["en"]} fallbackLanguage="en" browserLanguages={[]}>
        <NoticesProvider>
          <LocationProvider>
            <ChainProvider>
              <ForecastProvider loader={loader}>
                <DaySelectionProvider>
                  <HeaderStatusProvider>
                    <LocationPicker searchDelay={0} services={{ fetchElevation: async () => undefined }} />
                    <ChooseInnsbruck />
                    <Reload />
                    <DaySlider />
                    <MeteogramPanel />
                  </HeaderStatusProvider>
                </DaySelectionProvider>
              </ForecastProvider>
            </ChainProvider>
          </LocationProvider>
        </NoticesProvider>
      </I18nProvider>
    </ConfigProvider>,
  );
}

const gpsButton = () => screen.getByRole("button", { name: "Current location" });
const fieldIcon = () => gpsButton().querySelector("svg")!.getAttribute("data-icon");
const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

describe("change of place (REQ-751, REQ-955)", () => {
  it("REQ-955: on a phone the field's symbol turns after the delay while the new place loads; no text, no card", async () => {
    fakeDevice(true);
    const { loader, pending } = pendingLoader();
    renderPage(loader);
    // The first load: the day slider's box (REQ-737), the GPS symbol in the field.
    expect(screen.getByTestId("forecast-loading").closest('[data-region="day-slider"]')).not.toBeNull();
    expect(fieldIcon()).toBe("gps");
    await act(async () => pending[0]!(forecastFixture()));
    await screen.findByTestId("meteogram-scroll");
    const chart = document.querySelector("svg.meteogram-svg-integrated");
    expect(chart).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Innsbruck" }));
    // A load shorter than LOADING_DELAY_MS shows nothing (REQ-955).
    expect(fieldIcon()).toBe("gps");
    await wait(LOADING_DELAY_MS + 50);
    expect(fieldIcon()).toBe("refresh");
    expect(gpsButton().hasAttribute("data-loading")).toBe(true);
    expect(gpsButton().querySelector("svg")!.classList.contains("location__loading-icon")).toBe(true);
    // No message anywhere, the previous chart and days stay.
    expect(screen.queryByTestId("forecast-loading")).toBeNull();
    expect(document.querySelector(".meteogram__status")).toBeNull();
    expect(screen.getByTestId("day-slider-loading").hasAttribute("data-loading")).toBe(false);
    expect(document.querySelector("svg.meteogram-svg-integrated")).not.toBeNull();
    expect(screen.getAllByTestId("day-card").length).toBeGreaterThan(0);
    // The button keeps its name and function.
    expect((gpsButton() as HTMLButtonElement).disabled).toBe(false);

    await act(async () => pending[1]!(forecastFixture({ name: "Innsbruck" })));
    expect(fieldIcon()).toBe("gps");
    expect(gpsButton().hasAttribute("data-loading")).toBe(false);
  });

  it("a pull to refresh on a phone keeps the GPS symbol and shows the box over the days (REQ-737)", async () => {
    fakeDevice(true);
    const { loader, pending } = pendingLoader();
    renderPage(loader);
    await act(async () => pending[0]!(forecastFixture()));
    await screen.findByTestId("meteogram-scroll");
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(screen.getByTestId("day-slider-loading").hasAttribute("data-loading")).toBe(true);
    expect(fieldIcon()).toBe("gps");
    await act(async () => pending[1]!(forecastFixture()));
  });

  it("REQ-955: a PC keeps the GPS symbol and shows the one display in the header row, nothing over the chart", async () => {
    fakeDevice(false);
    const { loader, pending } = pendingLoader();
    renderPage(loader);
    await act(async () => pending[0]!(forecastFixture()));
    await screen.findByTestId("meteogram-scroll");

    fireEvent.click(screen.getByRole("button", { name: "Innsbruck" }));
    expect(fieldIcon()).toBe("gps");
    await wait(LOADING_DELAY_MS + 50);
    expect(fieldIcon()).toBe("gps");
    const message = screen.getByTestId("forecast-loading");
    expect(message.textContent).toBe("Loading forecast…");
    expect(message.closest(".location__status-slot")).not.toBeNull();
    expect(message.closest('[data-region="meteogram"]')).toBeNull();
    expect(screen.queryByTestId("day-slider-loading")).toBeNull();

    await act(async () => pending[1]!(forecastFixture({ name: "Innsbruck" })));
    expect(screen.queryByTestId("forecast-loading")).toBeNull();
  });

  it("turns the symbol, and not with prefers-reduced-motion (LocationPicker.css)", () => {
    const css = readFileSync(
      join(dirname(dirname(fileURLToPath(import.meta.url))), "src/regions/LocationPicker/LocationPicker.css"),
      "utf8",
    );
    expect(css).toMatch(/\.location__loading-icon \.icon__turn \{[^}]*animation: location-loading-turn/);
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/\.location__loading-icon \.icon__turn \{[^}]*animation: none/);
  });

  // REQ-860: as in the day slider, the group inside the picture turns about the view box's centre, the circle's.
  it("turns the group inside the field's symbol about the circle's centre, not the picture (REQ-860)", async () => {
    fakeDevice(true);
    const { loader, pending } = pendingLoader();
    renderPage(loader);
    await act(async () => pending[0]!(forecastFixture()));
    await screen.findByTestId("meteogram-scroll");
    fireEvent.click(screen.getByRole("button", { name: "Innsbruck" }));
    await wait(LOADING_DELAY_MS + 50);
    const icon = gpsButton().querySelector("svg")!;
    expect(icon.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(icon.children).toHaveLength(1);
    const turn = icon.firstElementChild!;
    expect(turn.tagName.toLowerCase()).toBe("g");
    expect(turn.classList.contains("icon__turn")).toBe(true);
    expect(turn.querySelector("path")!.getAttribute("d")).toBe("M20 12a8 8 0 1 1-2.34-5.66L20 9M20 4v5h-5");

    const css = readFileSync(
      join(dirname(dirname(fileURLToPath(import.meta.url))), "src/regions/LocationPicker/LocationPicker.css"),
      "utf8",
    );
    const rule = /\n\.location__loading-icon \.icon__turn \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toContain("transform-box: view-box;");
    expect(rule).toContain("transform-origin: 12px 12px;");
    const own = /\n\.location__loading-icon \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(own).not.toMatch(/animation|transform/);
    await act(async () => pending[1]!(forecastFixture({ name: "Innsbruck" })));
  });
});
