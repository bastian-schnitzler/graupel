// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * ICON Global on the native ICON grid (REQ-926): since 2026-11-30 Open-Meteo serves icon_global from the native grid,
 * the run metadata under dwd_icon_global_native; dwd_icon stopped at the last run of the regular grid (30 November,
 * 12 UTC). A place outside ICON-EU with ICON Global in its chain (Nairobi) shows ICON Global in the first model header,
 * and the info popover of ICON Global names the run of the native metadata (1 December, 18 UTC), followed by the
 * longer 12 UTC run that completes the series. In every device class (REQ-745).
 *
 * No automatic chain holds ICON Global (generator/sources/regions.yaml; it is the terminal of none and too coarse for
 * the fallback), so the test adds a region around Nairobi with the chain ICON Global > IFS to the shipped
 * `regions.geojson`. The `meta.json` documents are the ones recorded on 2026-12-01 for the download library's test
 * (packages/download/test/fixtures/icon-global-native-2026-12-01.json); the clock stands at the time of that
 * recording. The Single Runs API answered the recording with 429, so the 12 UTC run is a synthetic answer of 180 hours,
 * as in the library's test.
 */
import { readFileSync } from "node:fs";
import type { Route } from "@playwright/test";
import { expect, test, type Page } from "./fixtures.ts";
import { fakeForecast } from "./openMeteo.ts";

const APP = "http://localhost:4175/";
const HOUR_MS = 3_600_000;
const RECORDING = JSON.parse(
  readFileSync(
    new URL("../../../packages/download/test/fixtures/icon-global-native-2026-12-01.json", import.meta.url),
    "utf8",
  ),
) as { now: number; regular_grid_meta: Record<string, unknown>; exchanges: { url: string; status: number; body: unknown }[] };
const REGIONS = JSON.parse(readFileSync(new URL("../../../model-data/regions.geojson", import.meta.url), "utf8")) as {
  features: unknown[];
};
/** Fixed time: Tuesday, 1 December 2026, 22:45 UTC, when the answers were recorded. */
const FIXED_NOW = RECORDING.now;
const NOW_HOUR = Math.floor(FIXED_NOW / HOUR_MS) * HOUR_MS;
/** Start of the 12 UTC run of 1 December, the longer run behind the end of the series. */
const RUN_12 = Date.UTC(2026, 11, 1, 12);
/** ICON Global has values through 9 December, 00:00 UTC (180 h after 12 UTC), as in the recorded answer. */
const ICON_HOURS = (RUN_12 + 181 * HOUR_MS - NOW_HOUR) / HOUR_MS;
const NAIROBI = { name: "Nairobi", lat: -1.2864, lon: 36.8172, elevation: 1795 };

/** Recorded `meta.json` by data path: the native grid, its ensemble and the regular grid that stopped on 30 November. */
const META: Record<string, unknown> = { ...RECORDING.regular_grid_meta };
for (const exchange of RECORDING.exchanges) {
  const path = /\/data\/([^/]+)\/static\/meta\.json$/.exec(exchange.url)?.[1];
  if (path && exchange.status === 200) META[path] = exchange.body;
}

/** The shipped regions plus one around Nairobi whose chains start with ICON Global. */
const REGIONS_WITH_ICON_GLOBAL = {
  ...REGIONS,
  features: [
    {
      type: "Feature",
      properties: {
        id: "e2e_icon_global",
        name: "Nairobi (ICON Global)",
        priority: 30,
        group: "Africa",
        area_km2: 196000,
        main_chain_ids: ["icon_global", "ecmwf_ifs"],
        cloud_chain_ids: ["icon_global", "ecmwf_ifs025"],
      },
      geometry: {
        type: "MultiPolygon",
        coordinates: [[[[35, -3], [39, -3], [39, 1], [35, 1], [35, -3]]]],
      },
    },
    ...REGIONS.features,
  ],
};

/** Single Runs answer of ICON Global's 12 UTC run: 180 hours of values, null in the hours asked beyond. */
function singleRun(route: Route) {
  const params = new URL(route.request().url()).searchParams;
  if (params.get("models") !== "icon_global" || params.get("run") !== "2026-12-01T12:00") {
    return route.fulfill({ json: { timezone: "GMT", hourly: { time: [] } } });
  }
  const variables = (params.get("hourly") ?? "").split(",").filter(Boolean);
  const hours = Number(params.get("forecast_hours") ?? 0);
  const times = Array.from({ length: hours }, (_, h) => RUN_12 + h * HOUR_MS);
  const hourly: Record<string, unknown> = { time: times.map((ms) => new Date(ms).toISOString().slice(0, 16)) };
  for (const variable of variables) hourly[variable] = times.map((_, h) => (h <= 180 ? 20 : null));
  return route.fulfill({ json: { timezone: "GMT", hourly } });
}

test.use({ timezoneId: "UTC", locale: "en-GB" });

let errors: string[] = [];
let metaPaths: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  metaPaths = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.clock.setFixedTime(FIXED_NOW);
  await page.route("**/assets/regions-*.geojson", (route) => route.fulfill({ json: REGIONS_WITH_ICON_GLOBAL }));
  await page.route("https://api.open-meteo.com/v1/forecast**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const ahead = Number(params.get("forecast_hours") ?? 0);
    const icon = params.get("models") === "icon_global";
    return fakeForecast(route, { now: FIXED_NOW, cutHours: icon ? Math.max(0, ahead - ICON_HOURS) : 0 });
  });
  await page.route("https://api.open-meteo.com/data/**", (route: Route) => {
    const path = /\/data\/([^/]+)\/static\/meta\.json$/.exec(route.request().url())?.[1] ?? "";
    metaPaths.push(path);
    return route.fulfill({ json: META[path] ?? {} });
  });
  await page.route("https://single-runs-api.open-meteo.com/**", singleRun);
  await page.route("https://api.open-meteo.com/v1/elevation**", (route) => route.fulfill({ json: { elevation: [1795] } }));
  await page.addInitScript((place) => window.localStorage.setItem("graupel.lastPlace", JSON.stringify(place)), NAIROBI);
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

const meteogram = (page: Page) => page.locator('[data-region="meteogram"]');
const chart = (page: Page) => meteogram(page).locator("svg.meteogram-svg-integrated");

/** The models of the chart's headers in order. */
function headerModels(page: Page) {
  return chart(page)
    .locator('[data-testid="model-label-segment"]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-model") ?? ""));
}

test("Nairobi: ICON Global in the model header, the run from the native metadata in the info popover", async ({
  page,
}, testInfo) => {
  await page.goto(APP);
  await expect(chart(page)).toBeVisible();
  await expect(page.getByTestId("forecast-loading")).toHaveCount(0);

  // ICON Global first, IFS after it.
  await expect.poll(async () => (await headerModels(page))[0]).toBe("ICON Global");

  // The run comes from the native grid; the stopped regular-grid metadata is not asked.
  expect(metaPaths).toContain("dwd_icon_global_native");
  expect(metaPaths).not.toContain("dwd_icon");

  await page.screenshot({ path: testInfo.outputPath("icon-global-native-chart.png") });

  // The info button of ICON Global's header names the 18 UTC run of 1 December (120 h), then the 12 UTC run (180 h)
  // that completes the series, not the last regular-grid run of 30 November.
  const item = meteogram(page).locator('.model-header-info__item[data-model="ICON Global"]');
  await item.getByTestId("model-header-info-button").click();
  const popover = page.getByTestId("model-info-popover");
  await expect(popover).toBeVisible();
  const runs = popover.getByTestId("model-info-main-runs").locator(".model-info__run");
  await expect(runs.first()).toContainText(/^01\/12, 18:00 · 120 h run, until 06\/12, 19:00/);
  await expect(runs.nth(1)).toHaveText("+ 01/12, 12:00 · 180 h run, 06/12, 19:00 – 09/12, 01:00");
  await expect(popover).not.toContainText("30/11, 12:00");
  await page.screenshot({ path: testInfo.outputPath("icon-global-native-popover.png") });
});
