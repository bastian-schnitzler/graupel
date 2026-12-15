// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Where the loading display stands (REQ-955, before REQ-497, REQ-938, REQ-940): on a PC and a tablet "Loading
 * forecast…" with the turning refresh symbol in the place row's free room, plain text, for every load; no box over the
 * days and no card over the chart. The first load without a forecast shows neither the day slider nor the meteogram
 * there until it has ended. A phone has no slot. In the full-screen view below the model headers' row (`statusTop`).
 * The layout itself is measured in e2e/updating-message.spec.ts and e2e/loading-indicator.spec.ts.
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
import { STATUS_GAP_PX, statusTextFits, statusTop } from "../src/regions/MeteogramPanel/ChartStatus.tsx";
import { HeaderStatusProvider } from "../src/state/headerStatus.tsx";
import {
  COARSE_POINTER_QUERY,
  ChainProvider,
  DaySelectionProvider,
  ForecastProvider,
  LOADING_DELAY_MS,
  LocationProvider,
  PHONE_QUERY,
  useLocation,
  type ForecastLoader,
} from "../src/state/index.ts";
import { forecastFixture } from "./forecastFixture.ts";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const css = (path: string) => readFileSync(join(root, path), "utf8");

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

/** matchMedia and screen stand-ins of a desktop, a phone or a tablet (iPad Pro 11 upright). */
function fakeDevice(kind: "desktop" | "phone" | "tablet") {
  vi.stubGlobal("screen", kind === "tablet" ? { width: 834, height: 1194 } : { width: 0, height: 0 });
  vi.stubGlobal(
    "matchMedia",
    (query: string) =>
      ({
        media: query,
        matches: (kind === "phone" && query === PHONE_QUERY) || (kind === "tablet" && query === COARSE_POINTER_QUERY),
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        onchange: null,
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
  );
}

/** A loader whose loads stay pending until the test settles them. */
function pendingLoader() {
  const pending: ((result: ForecastResult) => void)[] = [];
  const loader = vi.fn<ForecastLoader>(() => new Promise<ForecastResult>((resolve) => pending.push(resolve)));
  return { loader, pending };
}

const INNSBRUCK = { name: "Innsbruck", lat: 47.2627, lon: 11.3945, elevation: 574 };

function ChooseInnsbruck() {
  const { setLocation } = useLocation();
  return (
    <button type="button" onClick={() => setLocation(INNSBRUCK)}>
      Innsbruck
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

const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

describe.each(["desktop", "tablet"] as const)("%s: in the place row (REQ-940, REQ-955)", (kind) => {
  it("REQ-955: the first load stands in the place row at once; slider and meteogram wait until it has ended", async () => {
    fakeDevice(kind);
    const { loader, pending } = pendingLoader();
    renderPage(loader);
    const slot = screen.getByTestId("header-status-slot");
    const message = await screen.findByTestId("forecast-loading");
    expect(message.parentElement).toBe(slot);
    expect(message.textContent).toBe("Loading forecast…");
    // No box "Horizon", no meteogram card meanwhile.
    expect(document.querySelector('[data-region="day-slider"]')).toBeNull();
    expect(screen.queryByTestId("meteogram-card")).toBeNull();
    expect(screen.queryByTestId("day-slider-empty")).toBeNull();

    await act(async () => pending[0]!(forecastFixture()));
    await screen.findByTestId("meteogram-scroll");
    expect(screen.queryByTestId("forecast-loading")).toBeNull();
    expect(document.querySelector('[data-region="day-slider"]')).not.toBeNull();
    expect(screen.queryByTestId("day-slider-loading")).toBeNull();
  });

  it("REQ-955: another place stands in the place row's slot with the turning symbol after the delay, nothing over the chart", async () => {
    fakeDevice(kind);
    const { loader, pending } = pendingLoader();
    renderPage(loader);
    await act(async () => pending[0]!(forecastFixture()));
    await screen.findByTestId("meteogram-scroll");
    const slot = screen.getByTestId("header-status-slot");
    expect(slot.closest('[data-region="location"]')).not.toBeNull();
    expect(slot.querySelector('[data-testid="forecast-loading"]')).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Innsbruck" }));
    // Not before the delay (REQ-497).
    expect(screen.queryByTestId("forecast-loading")).toBeNull();
    await wait(LOADING_DELAY_MS + 50);
    const message = screen.getByTestId("forecast-loading");
    expect(message.textContent).toBe("Loading forecast…");
    expect(message.getAttribute("role")).toBe("status");
    expect(message.parentElement).toBe(slot);
    expect(message.classList.contains("meteogram__status--header")).toBe(true);
    expect(document.querySelector('[data-region="meteogram"] .meteogram__status')).toBeNull();
    const icon = screen.getByTestId("loading-status-icon");
    expect(message.contains(icon)).toBe(true);
    expect(icon.querySelector("g.icon__turn")).not.toBeNull();
    // The place field's symbol does not turn (REQ-753 is replaced).
    expect(document.querySelector(".location__loading-icon")).toBeNull();

    await act(async () => pending[1]!(forecastFixture({ name: "Innsbruck" })));
    await act(async () => {});
    expect(screen.queryByTestId("forecast-loading")).toBeNull();
    expect(slot.querySelector('[data-testid="forecast-loading"]')).toBeNull();
  });
});

describe("phone (REQ-955)", () => {
  it("has no slot in its place row; a new place turns the field's symbol after the delay, without text", async () => {
    fakeDevice("phone");
    const { loader, pending } = pendingLoader();
    renderPage(loader);
    // The first load in the day slider's box.
    expect(screen.getByTestId("day-slider-empty").textContent).toBe("Loading forecast…");
    await act(async () => pending[0]!(forecastFixture()));
    await screen.findByTestId("meteogram-scroll");
    expect(screen.queryByTestId("header-status-slot")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Innsbruck" }));
    expect(document.querySelector(".location__loading-icon")).toBeNull();
    await wait(LOADING_DELAY_MS + 50);
    expect(document.querySelector(".location__loading-icon")).not.toBeNull();
    expect(screen.queryByTestId("forecast-loading")).toBeNull();
    await act(async () => pending[1]!(forecastFixture({ name: "Innsbruck" })));
    await act(async () => {});
    expect(document.querySelector(".location__loading-icon")).toBeNull();
  });
});

describe("only the symbol where the room is short (REQ-955)", () => {
  it("the text fits where the slot holds symbol and text; unknown widths count as fitting", () => {
    expect(statusTextFits(200, 26, 150)).toBe(true);
    expect(statusTextFits(170, 26, 150)).toBe(false);
    expect(statusTextFits(0, 26, 150)).toBe(true);
    expect(statusTextFits(100, 26, 0)).toBe(true);
  });
});

describe("below the model headers' row (REQ-938)", () => {
  it("stands the gap below the lowest header box, relative to its parent", () => {
    const headers = [
      { top: 110, bottom: 130 },
      { top: 110, bottom: 131.5 },
    ];
    expect(statusTop(headers, 100)).toBe(31.5 + STATUS_GAP_PX);
    expect(statusTop(headers, 100, 0)).toBe(31.5);
  });

  it("stays at the top without headers or with headers of no height", () => {
    expect(statusTop([], 100)).toBeNull();
    expect(statusTop([{ top: 120, bottom: 120 }], 100)).toBeNull();
  });
});

describe("style", () => {
  it("the place row's slot takes no room of its own while empty (LocationPicker.css)", () => {
    const text = css("src/regions/LocationPicker/LocationPicker.css");
    expect(text).toMatch(/\.location__status-slot \{[^}]*flex: 0 1 0;[^}]*min-width: 0;/);
    expect(text).toMatch(/\.location__status-slot \{[^}]*margin-inline-start: calc\(-1 \* var\(--space-2\)\);/);
    expect(text).toMatch(/\.location__status-slot:has\(> \.meteogram__status--header\),[^{]*\{[^}]*flex-grow: 1;/);
  });

  it("plain text in the place row; the symbol turns, and not with prefers-reduced-motion (MeteogramPanel.css)", () => {
    const text = css("src/regions/MeteogramPanel/MeteogramPanel.css");
    expect(text).not.toMatch(/\.meteogram__status--header \{[^}]*(border|background|box-shadow):/);
    expect(text).toMatch(/\.meteogram__status--plain \{[^}]*border: 0;[^}]*box-shadow: none;/);
    expect(text).toMatch(/\.meteogram__status-icon \.icon__turn \{[^}]*animation: meteogram-status-turn/);
    const after = text.slice(text.indexOf("@keyframes meteogram-status-turn"));
    const reduced = after.slice(after.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/\.meteogram__status-icon \.icon__turn,[^{]*\{[^}]*animation: none/);
  });

  it("a tablet's pull shows only the symbol in the place row, turning with the pull (MeteogramPanel.css)", () => {
    const text = css("src/regions/MeteogramPanel/MeteogramPanel.css");
    expect(text).toMatch(/html\[data-meteogram-pull\] \.meteogram__status--pull \{[^}]*opacity: var\(--meteogram-pull-progress/);
    expect(text).toMatch(
      /\.meteogram__status--pull \.meteogram__status-icon \.icon__turn \{[^}]*rotate\(calc\(var\(--meteogram-pull-progress/,
    );
  });
});
