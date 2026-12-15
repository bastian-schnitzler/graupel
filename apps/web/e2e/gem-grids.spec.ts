// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * GEM Regional on the new RDPS grid (REQ-929): in May 2026 ECCC ended the polar-stereographic RDPS grid; Open-Meteo
 * keeps the model id cmc_gem_rdps, but the run metadata under that path stopped at the run of 26 May 2026, 06 UTC, the
 * running runs are under cmc_gem_rdps_10km. A place in Canada whose chain starts with RDPS (Iqaluit: GEM Regional >
 * IFS, the automatic chain of the region Canada) shows GEM Regional in the first model header, and its info popover
 * names the current run of the new metadata (1 December, 18 UTC), not the run of May. In every device class (REQ-745).
 *
 * The `meta.json` documents are the ones recorded on 2026-12-01 for the download library's test
 * (packages/download/test/fixtures/gem-grids-2026-12-01.json); the clock stands at the time of that recording.
 */
import { readFileSync } from "node:fs";
import type { Route } from "@playwright/test";
import { expect, test, type Page } from "./fixtures.ts";
import { fakeForecast } from "./openMeteo.ts";

const APP = "http://localhost:4175/";
const HOUR_MS = 3_600_000;
const RECORDING = JSON.parse(
  readFileSync(new URL("../../../packages/download/test/fixtures/gem-grids-2026-12-01.json", import.meta.url), "utf8"),
) as { now: number; regular_grid_meta: Record<string, unknown>; exchanges: { url: string; status: number; body: unknown }[] };
/** Fixed time: Tuesday, 1 December 2026, 23:12 UTC, when the answers were recorded. */
const FIXED_NOW = RECORDING.now;
const NOW_HOUR = Math.floor(FIXED_NOW / HOUR_MS) * HOUR_MS;
/** GEM Regional's 18 UTC run has values through 5 December, 06:00 UTC (84 h), as in the recorded answer. */
const RDPS_HOURS = (Date.UTC(2026, 11, 5, 7) - NOW_HOUR) / HOUR_MS;
const IQALUIT = { name: "Iqaluit", lat: 63.7494, lon: -68.5219, elevation: 34 };

/** Recorded `meta.json` by data path: the new grids and the old paths that stopped on 26 May 2026. */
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
    const rdps = params.get("models") === "cmc_gem_rdps";
    return fakeForecast(route, { now: FIXED_NOW, cutHours: rdps ? Math.max(0, ahead - RDPS_HOURS) : 0 });
  });
  await page.route("https://api.open-meteo.com/data/**", (route: Route) => {
    const path = /\/data\/([^/]+)\/static\/meta\.json$/.exec(route.request().url())?.[1] ?? "";
    metaPaths.push(path);
    return route.fulfill({ json: META[path] ?? {} });
  });
  await page.route("https://single-runs-api.open-meteo.com/**", (route) =>
    route.fulfill({ json: { timezone: "GMT", hourly: { time: [] } } }),
  );
  await page.route("https://api.open-meteo.com/v1/elevation**", (route) => route.fulfill({ json: { elevation: [34] } }));
  await page.addInitScript((place) => window.localStorage.setItem("graupel.lastPlace", JSON.stringify(place)), IQALUIT);
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

const meteogram = (page: Page) => page.locator('[data-region="meteogram"]');
const chart = (page: Page) => meteogram(page).locator("svg.meteogram-svg-integrated");

/** The chart's model headers in order: model and span in chart units. */
function headers(page: Page) {
  return chart(page)
    .locator('[data-testid="model-label-segment"]')
    .evaluateAll((nodes) =>
      nodes.map((node) => ({
        model: node.getAttribute("data-model") ?? "",
        start: Number(node.getAttribute("data-start-x")),
        end: Number(node.getAttribute("data-end-x")),
      })),
    );
}

test("Iqaluit: GEM Regional in the model header, the current run from cmc_gem_rdps_10km in the info popover", async ({
  page,
}, testInfo) => {
  await page.goto(APP);
  await expect(chart(page)).toBeVisible();
  await expect(page.getByTestId("forecast-loading")).toHaveCount(0);

  // The chain of Canada at Iqaluit: GEM Regional first, IFS where it ends.
  await expect.poll(async () => (await headers(page)).map((header) => header.model)).toEqual([
    "GEM Regional",
    "ECMWF IFS HRES 9km",
  ]);
  const drawn = await headers(page);
  expect(drawn[1]!.start).toBeCloseTo(drawn[0]!.end, 0);
  expect(drawn[0]!.end).toBeGreaterThan(drawn[0]!.start);

  // The run comes from the new grid; the stopped polar-stereographic metadata is not asked.
  expect(metaPaths).toContain("cmc_gem_rdps_10km");
  expect(metaPaths).not.toContain("cmc_gem_rdps");

  await page.screenshot({ path: testInfo.outputPath("gem-grids-chart.png") });

  // The info button of GEM Regional's header names the 18 UTC run of 1 December (84 h), not the run of 26 May.
  const item = meteogram(page).locator('.model-header-info__item[data-model="GEM Regional"]');
  await item.getByTestId("model-header-info-button").click();
  const popover = page.getByTestId("model-info-popover");
  await expect(popover).toBeVisible();
  const runs = popover.getByTestId("model-info-main-runs").locator(".model-info__run");
  await expect(runs.first()).toContainText(/^01\/12, 18:00 · 84 h run, until 05\/12, 07:00/);
  await expect(popover).not.toContainText("26/05");
  await page.screenshot({ path: testInfo.outputPath("gem-grids-popover.png") });
});
