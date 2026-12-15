// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The elevation of every place from the elevation API (REQ-952): also a hit of the place search gets the terrain
 * elevation at its coordinates, below the search field and in the meteogram; the elevation of the place search (Salta:
 * 1054 m) is not shown, only stands in when the elevation API has none. A point clicked in the full-screen map gets its
 * elevation the same way. Search and elevation API are intercepted (no network); runs in every device class.
 */
import { expect, test, type Page } from "./fixtures.ts";
import { fakeForecast } from "./openMeteo.ts";

const APP = "http://localhost:4175/";
/** Fixed time: Wednesday, 28 October 2026, 11:00 UTC. */
const FIXED_NOW = Date.UTC(2026, 9, 28, 11);
// 1×1 transparent PNG for map tiles.
const TILE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
/** Salta as the place search (GeoNames) has it: 1054 m; the terrain there is 1178 m (REQ-952). */
const SALTA = { name: "Salta", latitude: -24.7859, longitude: -65.41166, elevation: 1054, admin1: "Salta", country: "Argentina" };
const SALTA_TERRAIN = 1178;
/** The terrain elevation of every other point (a point clicked in the map). */
const POINT_TERRAIN = 1190;

test.use({ locale: "en-GB", timezoneId: "UTC" });

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.clock.setFixedTime(FIXED_NOW);
  await page.route("https://api.open-meteo.com/v1/forecast**", (route) => fakeForecast(route, { now: FIXED_NOW }));
  await page.route("https://geocoding-api.open-meteo.com/**", (route) => {
    const name = new URL(route.request().url()).searchParams.get("name") ?? "";
    return route.fulfill({ json: { results: name.startsWith("Sal") ? [SALTA] : [] } });
  });
  await page.route("https://*.tile.opentopomap.org/**", (route) =>
    route.fulfill({ body: TILE, contentType: "image/png" }),
  );
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

const chart = (page: Page) => page.locator('[data-region="meteogram"] svg.meteogram-svg-integrated');

/** Whether an elevation request asks for Salta. */
function asksForSalta(url: string) {
  const params = new URL(url).searchParams;
  return Number(params.get("latitude")) === SALTA.latitude && Number(params.get("longitude")) === SALTA.longitude;
}

/**
 * The elevation API: 1178 m at Salta, 1190 m elsewhere; `hold` keeps its answers back until it is resolved, `none`
 * answers without a value (as after the daily limit; an error status would log a console error, the unit tests cover
 * it). Returns the URLs asked.
 */
async function elevationApi(page: Page, { hold, none = false }: { hold?: Promise<void>; none?: boolean } = {}) {
  const asked: string[] = [];
  await page.route("https://api.open-meteo.com/v1/elevation**", async (route) => {
    const url = route.request().url();
    asked.push(url);
    if (hold) await hold;
    if (none) return route.fulfill({ json: { elevation: [null] } });
    return route.fulfill({ json: { elevation: [asksForSalta(url) ? SALTA_TERRAIN : POINT_TERRAIN] } });
  });
  return asked;
}

/** Searches "Salta" in the place row and takes the hit. */
async function searchSalta(page: Page) {
  await page.goto(APP);
  await expect(chart(page)).toBeVisible();
  const row = page.locator('[data-region="location"]');
  const field = row.getByRole("combobox", { name: "Search for a place" });
  await field.fill("Salta");
  const option = row.getByRole("option", { name: /Salta/ });
  // The list of hits shows no elevation (REQ-952).
  await expect(option).not.toContainText(" m");
  await option.click();
  await expect(field).toHaveValue("Salta");
}

/**
 * The elevation below the search field (`elevation` as the page shows it, e.g. 1178): on the desktop in the line below
 * the place row ("1,178 m"), in the phone's design (also a tablet's) between the day slider's grips with the place's
 * name ("Salta, 1178 m", REQ-562).
 */
async function expectRowElevation(page: Page, deviceClass: string, name: string, elevation: number) {
  if (deviceClass === "desktop") {
    await expect(page.locator('[data-region="location"]').getByTestId("location-elevation")).toHaveText(
      `${elevation.toLocaleString("en-GB")} m`,
    );
  } else await expect(page.getByTestId("day-slider-caption")).toHaveText(`${name}, ${elevation} m`);
}

test("REQ-952: a hit of the place search shows the elevation API's elevation, below the search field and in the meteogram", async ({
  page,
  deviceClass,
}) => {
  let release = () => {};
  const asked = await elevationApi(page, { hold: new Promise<void>((resolve) => (release = resolve)) });
  await searchSalta(page);

  // Until the elevation API answers the elevation is not known ("n/a" on the desktop, no elevation in the caption of
  // the phone's design): never the place search's 1054 m.
  await expect.poll(() => asked.some(asksForSalta)).toBe(true);
  if (deviceClass === "desktop") {
    await expect(page.locator('[data-region="location"]').getByTestId("location-elevation")).toHaveText("n/a");
  } else await expect(page.getByTestId("day-slider-caption")).toHaveText("Salta");
  await expect(page.getByText(/1,?054 m/)).toHaveCount(0);

  release();
  await expectRowElevation(page, deviceClass, "Salta", 1178);
  // The meteogram's elevation line at the place's elevation, with its elevation.
  await expect(chart(page)).toContainText("1178 m");
  await expect(chart(page)).not.toContainText("1054 m");
  await expect(page.getByText(/1,?054 m/)).toHaveCount(0);
});

test("REQ-952: without an elevation from the elevation API the place search's elevation stands in", async ({
  page,
  deviceClass,
}) => {
  const asked = await elevationApi(page, { none: true });
  await searchSalta(page);
  await expect.poll(() => asked.some(asksForSalta)).toBe(true);
  await expectRowElevation(page, deviceClass, "Salta", 1054);
  await expect(chart(page)).toContainText("1054 m");
});

test("REQ-952: a point clicked in the map next to the hit gets its elevation from the elevation API", async ({
  page,
  deviceClass,
}) => {
  const asked = await elevationApi(page);
  await searchSalta(page);
  await expect(chart(page)).toContainText("1178 m");

  await page.getByRole("button", { name: "Map", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Map" });
  const map = dialog.locator('[data-map="opentopomap"]');
  await expect(map.locator(".leaflet-map-pane")).toHaveCount(1);
  // The map opens at the hit: below the search field in the map (not on a phone, REQ-641) its terrain elevation.
  const facts = dialog.locator(".map-dialog__tools .location__facts");
  if (deviceClass !== "phone") await expect(facts.getByTestId("location-elevation")).toHaveText("1,178 m");

  // A point next to it, away from the controls of the map: its elevation below the search field in the map at once,
  // on a phone after OK.
  const box = (await map.boundingBox())!;
  await map.click({ position: { x: box.width / 2 + 60, y: box.height / 2 + 60 } });
  if (deviceClass !== "phone") await expect(facts.getByTestId("location-elevation")).toHaveText("1,190 m");
  await dialog.getByRole("button", { name: "OK" }).click();
  await expect(dialog).toHaveCount(0);

  const field = page.locator('[data-region="location"]').getByRole("combobox");
  await expect(field).toHaveValue(/^\d+\.\d{4}° S · \d+\.\d{4}° W$/);
  await expectRowElevation(page, deviceClass, await field.inputValue(), 1190);
  expect(asked.filter((url) => !asksForSalta(url)).length).toBeGreaterThan(0);
  await expect(chart(page)).toContainText("1190 m");
});
