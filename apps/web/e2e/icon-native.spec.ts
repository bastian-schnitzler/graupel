// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * ICON-D2 and ICON-EU on the native ICON grids (REQ-769): since 2026-11-30 Open-Meteo serves both from the native grid,
 * the run metadata under dwd_icon_d2_native and dwd_icon_eu_native; dwd_icon_d2 and dwd_icon_eu stopped at the last
 * run of the regular grid (30 November). A place in Germany (München) shows ICON-D2 in the first model header, the
 * chart is complete (ICON-D2, ICON-EU, IFS one after the other, without a gap), and the info popover of ICON-D2 names
 * the run of the native metadata. In every device class (REQ-745).
 *
 * The `meta.json` documents are the ones recorded on 2026-12-01 for the download library's test
 * (packages/download/test/fixtures/icon-native-2026-12-01.json); the clock stands at the time of that recording.
 */
import { readFileSync } from "node:fs";
import type { Route } from "@playwright/test";
import { expect, test, type Page } from "./fixtures.ts";
import { fakeForecast } from "./openMeteo.ts";

const APP = "http://localhost:4175/";
const HOUR_MS = 3_600_000;
const RECORDING = JSON.parse(
  readFileSync(new URL("../../../packages/download/test/fixtures/icon-native-2026-12-01.json", import.meta.url), "utf8"),
) as { now: number; regular_grid_meta: Record<string, unknown>; exchanges: { url: string; status: number; body: unknown }[] };
/** Fixed time: Tuesday, 1 December 2026, 21:12 UTC, when the answers were recorded. */
const FIXED_NOW = RECORDING.now;
const NOW_HOUR = Math.floor(FIXED_NOW / HOUR_MS) * HOUR_MS;
/** ICON-D2's 18 UTC run has values through 3 December, 18:00 UTC, as in the recorded answer: 46 hours from now. */
const D2_HOURS = (Date.UTC(2026, 11, 3, 19) - NOW_HOUR) / HOUR_MS;
const MUNICH = { name: "München", lat: 48.137, lon: 11.576, elevation: 519 };

/** Recorded `meta.json` by data path: the native grids and the regular ones that stopped on 30 November. */
const META: Record<string, unknown> = { ...RECORDING.regular_grid_meta };
for (const exchange of RECORDING.exchanges) {
  const path = /\/data\/([^/]+)\/static\/meta\.json$/.exec(exchange.url)?.[1];
  if (path && exchange.status === 200) META[path] = exchange.body;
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
  await page.route("https://api.open-meteo.com/v1/forecast**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const ahead = Number(params.get("forecast_hours") ?? 0);
    const d2 = params.get("models") === "icon_d2";
    return fakeForecast(route, { now: FIXED_NOW, cutHours: d2 ? Math.max(0, ahead - D2_HOURS) : 0 });
  });
  await page.route("https://api.open-meteo.com/data/**", (route: Route) => {
    const path = /\/data\/([^/]+)\/static\/meta\.json$/.exec(route.request().url())?.[1] ?? "";
    metaPaths.push(path);
    return route.fulfill({ json: META[path] ?? {} });
  });
  await page.route("https://api.open-meteo.com/v1/elevation**", (route) => route.fulfill({ json: { elevation: [519] } }));
  await page.addInitScript((place) => window.localStorage.setItem("graupel.lastPlace", JSON.stringify(place)), MUNICH);
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

const meteogram = (page: Page) => page.locator('[data-region="meteogram"]');
const chart = (page: Page) => meteogram(page).locator("svg.meteogram-svg-integrated");

/** The chart's model headers in order: model, label and span in chart units. */
function headers(page: Page) {
  return chart(page)
    .locator('[data-testid="model-label-segment"]')
    .evaluateAll((nodes) =>
      nodes.map((node) => ({
        model: node.getAttribute("data-model") ?? "",
        label: node.querySelector('[data-testid="model-header-label"]')?.textContent ?? "",
        start: Number(node.getAttribute("data-start-x")),
        end: Number(node.getAttribute("data-end-x")),
      })),
    );
}

test("München: ICON-D2 in the model header, the chart complete, the run from the native metadata", async ({
  page,
}, testInfo) => {
  await page.goto(APP);
  await expect(chart(page)).toBeVisible();
  await expect(page.getByTestId("forecast-loading")).toHaveCount(0);

  // Germany: ICON-D2 first, then ICON-EU and IFS, each taking over where the previous one ends.
  await expect.poll(async () => (await headers(page)).map((header) => header.model)).toEqual([
    "ICON-D2",
    "ICON-EU",
    "ECMWF IFS HRES 9km",
  ]);
  const drawn = await headers(page);
  expect(drawn[0]!.label).toContain("ICON-D2");
  for (let i = 1; i < drawn.length; i += 1) {
    expect(drawn[i]!.start, drawn[i]!.model).toBeCloseTo(drawn[i - 1]!.end, 0);
    expect(drawn[i]!.end).toBeGreaterThan(drawn[i]!.start);
  }
  expect(drawn[0]!.end).toBeGreaterThan(drawn[0]!.start);

  // The runs come from the native grids; the stopped regular-grid metadata is not asked.
  expect(metaPaths).toContain("dwd_icon_d2_native");
  expect(metaPaths).toContain("dwd_icon_eu_native");
  expect(metaPaths).not.toContain("dwd_icon_d2");
  expect(metaPaths).not.toContain("dwd_icon_eu");

  await page.screenshot({ path: testInfo.outputPath("icon-native-chart.png") });

  // The info button of ICON-D2's header names the 18 UTC run of 1 December, not the last regular-grid run.
  const item = meteogram(page).locator('.model-header-info__item[data-model="ICON-D2"]');
  await item.getByTestId("model-header-info-button").click();
  const popover = page.getByTestId("model-info-popover");
  await expect(popover).toBeVisible();
  await expect(popover.getByTestId("model-info-main-runs").locator(".model-info__run").first()).toContainText(
    /^01\/12, 18:00 · /,
  );
  await expect(popover).not.toContainText("30/11, 15:00");
  await page.screenshot({ path: testInfo.outputPath("icon-native-popover.png") });
});
