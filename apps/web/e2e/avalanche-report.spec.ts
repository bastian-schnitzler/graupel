// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * REQ-921: with the avalanche report button on, a newly chosen place asks Open-Meteo first; only then does the page
 * load the boundaries of the warning service whose outline holds the place (that service's file alone) and the EAWS
 * bulletin of tomorrow once it is out. The EAWS answers come from the trimmed copies of 1 and 2 December 2026
 * (test/fixtures/avalanche-bulletins/). Runs in every device class.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "./fixtures.ts";
import { fakeForecast } from "./openMeteo.ts";

const APP = "http://localhost:4175/";
/** Fixed time: Tuesday, 1 December 2026, 17:00 UTC (18:00 in the Alps): tomorrow's bulletins are out. */
const FIXED_NOW = Date.UTC(2026, 11, 1, 17);
const BULLETINS = resolve(dirname(fileURLToPath(import.meta.url)), "../test/fixtures/avalanche-bulletins");

test.use({ locale: "en-GB", timezoneId: "Europe/Vienna" });

/** Requests in the order they went out, by kind. */
let requests: string[] = [];
let errors: string[] = [];

/** What kind of request a URL is; null for the page's own files and the rest. */
function kind(url: string): string | null {
  if (url.startsWith("https://api.open-meteo.com/v1/forecast")) return "weather";
  if (url.startsWith("https://static.avalanche.report/")) return `bulletin ${url.split("/").at(-1)}`;
  const region = /avalanche-regions-([A-Za-z0-9-]+?)(?:-[A-Za-z0-9_]{8})?\.json/.exec(url);
  if (region) return `regions ${region[1]}`;
  return null;
}

test.beforeEach(async ({ page }) => {
  requests = [];
  errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    // A service without a bulletin file for the day answers 404 (as LWD Bayern before the season); the browser logs
    // that itself.
    if (message.location().url.startsWith("https://static.avalanche.report/")) return;
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("request", (request) => {
    const name = kind(request.url());
    if (name) requests.push(name);
  });
  await page.clock.setFixedTime(FIXED_NOW);
  await page.addInitScript(() => window.localStorage.setItem("graupel.avalancheButton", "true"));
  await page.route("https://api.open-meteo.com/v1/forecast**", (route) => fakeForecast(route, { now: FIXED_NOW }));
  await page.route("https://static.avalanche.report/**", (route) => {
    const name = new URL(route.request().url()).pathname.split("/").at(-1)!;
    const path = resolve(BULLETINS, name);
    return existsSync(path)
      ? route.fulfill({ body: readFileSync(path, "utf8"), contentType: "application/json", headers: { "access-control-allow-origin": "*" } })
      : route.fulfill({ status: 404, body: "", headers: { "access-control-allow-origin": "*" } });
  });
  await page.route("https://geocoding-api.open-meteo.com/**", (route) =>
    route.fulfill({
      json: {
        results: [
          { id: 1, name: "Sölden", latitude: 46.966, longitude: 11.007, elevation: 1368, country_code: "AT", country: "Austria", admin1: "Tyrol" },
        ],
      },
    }),
  );
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

async function choose(page: Page, name: string) {
  const field = page.locator('[data-region="location"]').getByRole("combobox").first();
  await field.fill(name);
  await page.getByRole("option", { name: new RegExp(name) }).first().click();
}

test("after a new place the weather goes first, then that service's boundaries and tomorrow's bulletin (REQ-921)", async ({
  page,
}) => {
  await page.goto(APP);
  await expect(page.locator('[data-region="meteogram"] svg.meteogram-svg-integrated')).toBeVisible();
  // The start place (Mont Blanc) has had its lookup; from here on only the new place counts. It lies within 500 m of
  // the border between Aosta (IT-23-AO-22, no bulletin in the fixtures) and Mont-Blanc (FR-03): the lookup reads both
  // services' files, Météo-France's last (REQ-947), and takes FR-03's current bulletin.
  await expect.poll(() => requests, { timeout: 15_000 }).toContain("bulletin 2026-12-02-FR.json");
  const before = new Set(requests.filter((name) => name.startsWith("regions")));
  requests = [];

  await choose(page, "Sölden");
  await expect.poll(() => requests).toContain("bulletin 2026-12-02-AT-07.json");
  const weather = requests.indexOf("weather");
  const avalanche = requests.findIndex((name) => name.startsWith("regions") || name.startsWith("bulletin"));
  expect(weather).toBeGreaterThanOrEqual(0);
  expect(avalanche).toBeGreaterThan(weather);
  // Only the file of Tyrol's service is new; tomorrow's bulletin was out, so today's is not asked for.
  const regions = requests.filter((name) => name.startsWith("regions") && !before.has(name));
  expect(regions.filter((name) => name !== "regions index")).toEqual(["regions AT-07"]);
  expect(requests.filter((name) => name.startsWith("bulletin"))).toEqual(["bulletin 2026-12-02-AT-07.json"]);
  // The weather is not held up: the meteogram stands.
  await expect(page.locator('[data-region="meteogram"] svg.meteogram-svg-integrated')).toBeVisible();
});

test("a failing bulletin request shows no error card (REQ-921)", async ({ page }) => {
  await page.route("https://static.avalanche.report/**", (route) => route.abort("failed"));
  // The browser logs the failed request itself; that is no error of the page.
  page.removeAllListeners("console");
  await page.goto(APP);
  await expect(page.locator('[data-region="meteogram"] svg.meteogram-svg-integrated')).toBeVisible();
  await expect.poll(() => requests.some((name) => name.startsWith("bulletin"))).toBe(true);
  await page.clock.runFor(1_000);
  await expect(page.getByTestId("error-card")).toHaveCount(0);
});
