// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Dashed lines without spikes in the website's meteogram (REQ-915): the felt temperature zigzagging from hour to hour
 * as in Brussels on the evening of 17.11.2026 with KNMI HARMONIE (9.2 / 7.1 / 8.3 / 9.6 / 5.8 °C) showed two spikes at
 * its sharp bends, the miter join SVG uses without `stroke-linejoin`. @graupel/meteogram joins every line path round
 * since REQ-916 (`LINE_JOIN`); here the website's chart, with its own layout and options, keeps that join on every
 * dashed line and on every other line of the temperature panel. Fixed clock. Real Chromium and the picture:
 * e2e/line-join.spec.ts.
 */
import { LINE_JOIN } from "@graupel/meteogram";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigProvider, DEFAULT_CONFIG } from "../src/config/index.ts";
import { I18nProvider } from "../src/i18n/index.ts";
import { MeteogramPanel } from "../src/regions/MeteogramPanel/index.ts";
import {
  ChainProvider,
  DaySelectionProvider,
  ForecastProvider,
  LocationProvider,
  resetDisplaySettings,
  type ForecastLoader,
} from "../src/state/index.ts";
import { FIXTURE_NOW, forecastFixture } from "./forecastFixture.ts";

/** Hour index of the fixture (27.10.2026 15:00 UTC) from which the felt temperature takes the reported values. */
const ZIGZAG_FROM = 40;
/** The felt temperature of the report, hour by hour (REQ-915). */
const ZIGZAG = [9.2, 7.1, 8.3, 9.6, 5.8];

/** The reported values at their hours; elsewhere 2 K below the temperature, up and down by 0.5 K on that day. */
function apparentTemperature(hour: number, temperature: number): number {
  const index = hour - ZIGZAG_FROM;
  if (index >= 0 && index < ZIGZAG.length) return ZIGZAG[index]!;
  const flip = hour >= 24 && hour < 48 ? (hour % 2 === 0 ? -0.5 : 0.5) : 0;
  return Math.round((temperature - 2 + flip) * 10) / 10;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse(FIXTURE_NOW));
  window.localStorage.clear();
  resetDisplaySettings();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.localStorage.clear();
  resetDisplaySettings();
  vi.restoreAllMocks();
});

/** The meteogram of the page with the zigzag of the felt temperature; dew point and humidity On (more lines). */
async function renderChart() {
  window.localStorage.setItem("graupel.dewPoint", "on");
  window.localStorage.setItem("graupel.relativeHumidity", "on");
  const loader = vi.fn<ForecastLoader>(async () =>
    forecastFixture({
      apparentTemperature,
      dewPoint: (hour, temperature) => temperature - 3 + (hour % 2 === 0 ? -0.6 : 0.6),
      relativeHumidity: (hour) => 75 + (hour % 2 === 0 ? -2 : 2),
    }),
  );
  const { container } = render(
    <ConfigProvider config={DEFAULT_CONFIG}>
      <I18nProvider languages={["en"]} fallbackLanguage="en" browserLanguages={[]}>
        <LocationProvider>
          <ChainProvider>
            <ForecastProvider loader={loader}>
              <DaySelectionProvider>
                <MeteogramPanel />
              </DaySelectionProvider>
            </ForecastProvider>
          </ChainProvider>
        </LocationProvider>
      </I18nProvider>
    </ConfigProvider>,
  );
  await screen.findByTestId("meteogram-attribution");
  return container.querySelector<SVGSVGElement>("svg.meteogram-svg-integrated")!;
}

/** Every stroked line path (no fill) of `root`. */
const linePaths = (root: ParentNode) =>
  [...root.querySelectorAll('path[fill="none"]')].filter(
    (path) => (path.getAttribute("stroke") ?? "none") !== "none",
  );

describe("line joins of the meteogram on the website (REQ-915)", () => {
  it("joins the dashed felt temperature round or bevelled, never miter", async () => {
    const svg = await renderChart();
    const felt = [...svg.querySelectorAll('[data-testid="apparent-temperature-path"]')];
    expect(felt.length).toBeGreaterThan(0);
    for (const path of felt) {
      expect(path.getAttribute("stroke-dasharray")).toBeTruthy();
      expect(["round", "bevel"]).toContain(path.getAttribute("stroke-linejoin"));
    }
    expect(LINE_JOIN).toBe("round");
    for (const path of felt) expect(path.getAttribute("stroke-linejoin")).toBe(LINE_JOIN);
  });

  it("joins every dashed line of the chart round or bevelled, never miter", async () => {
    const svg = await renderChart();
    const dashed = linePaths(svg).filter((path) => path.closest(".panel") && path.getAttribute("stroke-dasharray"));
    // Felt temperature, dew point and at least one more dashed line of the website's layout.
    expect(dashed.length).toBeGreaterThan(1);
    const joins = dashed.map((path) => path.getAttribute("stroke-linejoin"));
    expect(joins).not.toContain("miter");
    expect(joins).not.toContain(null);
    for (const join of joins) expect(["round", "bevel"]).toContain(join);
  });

  it("joins every line of the temperature panel round or bevelled, dashed or not", async () => {
    const svg = await renderChart();
    const panel = svg.querySelector(".panel-temperature")!;
    expect(panel).not.toBeNull();
    const lines = linePaths(panel).filter((path) => (path.getAttribute("d") ?? "").includes("L"));
    const ids = new Set(lines.map((path) => path.getAttribute("data-testid")));
    expect(ids).toContain("apparent-temperature-path");
    expect(ids).toContain("temperature-path");
    // Curves and dashed pieces of the areas; the guide lines of the axes are straight and have no bend to join.
    const curves = lines.filter((path) => path.getAttribute("clip-path"));
    expect(curves.length).toBeGreaterThan(1);
    for (const path of curves) expect(["round", "bevel"]).toContain(path.getAttribute("stroke-linejoin"));
  });
});
