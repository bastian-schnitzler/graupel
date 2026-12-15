// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * REQ-922, DEC-193, DEC-194: with the avalanche report switched on, desktop and tablet show a link with the avalanche
 * symbol in the place row behind the favourites, the phone an entry in its menu below the settings. It opens the
 * bulletin of the place's warning service for the day (target _blank, rel noopener), cannot be clicked while the
 * lookup runs; without a bulletin for today or tomorrow it opens the last one, named with its day (REQ-944), and it is
 * not there without a region or a bulletin this season. EAWS answers: the trimmed copies of 1 and 2 December 2026
 * (test/fixtures/avalanche-bulletins/); tomorrow's files are out from 17:00 (Alps). A place on the border of two
 * micro-regions opens the one with the higher danger level (REQ-947, test bulletins in test/fixtures/avalanche-border/).
 * Slovenia links to its own ALBINA site (REQ-948).
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Locator, type Page } from "./fixtures.ts";
import { fakeForecast } from "./openMeteo.ts";

const APP = "http://localhost:4175/";
const BULLETINS = resolve(dirname(fileURLToPath(import.meta.url)), "../test/fixtures/avalanche-bulletins");
/** Tuesday, 1 December 2026, 16:00 and 18:00 in the Alps. */
const AFTERNOON = Date.UTC(2026, 11, 1, 15);
const EVENING = Date.UTC(2026, 11, 1, 17);
/** When tomorrow's bulletins are out. */
const PUBLISHED = Date.UTC(2026, 11, 1, 16);

const PLACES: Record<string, { latitude: number; longitude: number; country_code: string; country: string }> = {
  Sölden: { latitude: 46.966, longitude: 11.007, country_code: "AT", country: "Österreich" },
  Chamonix: { latitude: 45.9237, longitude: 6.8694, country_code: "FR", country: "Frankreich" },
  Malbun: { latitude: 47.1017, longitude: 9.6097, country_code: "LI", country: "Liechtenstein" },
  München: { latitude: 48.1374, longitude: 11.5755, country_code: "DE", country: "Deutschland" },
  Garmisch: { latitude: 47.4917, longitude: 11.0955, country_code: "DE", country: "Deutschland" },
  Bormio: { latitude: 46.4675, longitude: 10.3703, country_code: "IT", country: "Italien" },
  Hinterglemm: { latitude: 47.3779, longitude: 12.5946, country_code: "AT", country: "Österreich" },
  "Gran Paradiso": { latitude: 45.517, longitude: 7.267, country_code: "IT", country: "Italien" },
  "Kranjska Gora": { latitude: 46.4845, longitude: 13.7856, country_code: "SI", country: "Slowenien" },
};
/** Trimmed test bulletins of 2 December with danger levels, for places on a border (REQ-947). */
const BORDER_BULLETINS = resolve(dirname(fileURLToPath(import.meta.url)), "../test/fixtures/avalanche-border");

test.use({ locale: "de-DE", timezoneId: "Europe/Vienna" });

let errors: string[] = [];
/** Holds the bulletin answers until released (`hold`). */
let gate: Promise<void> | null = null;

async function open(page: Page, now: number) {
  await page.clock.setFixedTime(now);
  await page.route("https://api.open-meteo.com/v1/forecast**", (route) => fakeForecast(route, { now }));
  await page.route("https://static.avalanche.report/**", async (route) => {
    if (gate) await gate;
    const name = new URL(route.request().url()).pathname.split("/").at(-1)!;
    const path = resolve(BULLETINS, name);
    const out = existsSync(path) && (now >= PUBLISHED || !name.startsWith("2026-12-02"));
    return out
      ? route.fulfill({ body: readFileSync(path, "utf8"), contentType: "application/json", headers: { "access-control-allow-origin": "*" } })
      : route.fulfill({ status: 404, body: "", headers: { "access-control-allow-origin": "*" } });
  });
  await page.route("https://geocoding-api.open-meteo.com/**", (route) => {
    const query = new URL(route.request().url()).searchParams.get("name") ?? "";
    const name = Object.keys(PLACES).find((key) => key.toLowerCase().startsWith(query.toLowerCase().slice(0, 4)));
    return route.fulfill({ json: { results: name ? [{ id: 1, name, elevation: 1000, ...PLACES[name] }] : [] } });
  });
  await page.goto(APP);
  await expect(page.locator('[data-region="meteogram"] svg.meteogram-svg-integrated')).toBeVisible();
}

async function choose(page: Page, name: string) {
  const field = page.locator('[data-region="location"]').getByRole("combobox").first();
  await field.fill(name);
  await page.getByRole("option", { name: new RegExp(name) }).first().click();
}

/** The link where the device class has it: place row, or the phone's menu (opened; `menu`: its button's name). */
async function avalancheLink(page: Page, phone: boolean, menu = "Menü"): Promise<Locator> {
  if (!phone) return page.locator('[data-region="location"] [data-testid="avalanche-link"]');
  const panel = page.getByTestId("phone-menu-panel");
  if (await panel.isHidden()) await page.getByTestId("phone-menu").getByRole("button", { name: menu, exact: true }).click();
  return panel.getByTestId("avalanche-link");
}

async function closeMenu(page: Page, phone: boolean) {
  if (phone && (await page.getByTestId("phone-menu-panel").isVisible())) await page.keyboard.press("Escape");
}

test.beforeEach(async ({ page }) => {
  errors = [];
  gate = null;
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    // A service without a bulletin file answers 404; the browser logs that itself.
    if (message.location().url.startsWith("https://static.avalanche.report/")) return;
    if (message.type() === "error") errors.push(message.text());
  });
  await page.addInitScript(() => window.localStorage.setItem("graupel.avalancheButton", "true"));
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

test("Sölden: today's bulletin at 16:00, a link that opens in a new tab (REQ-922)", async ({ page, deviceClass }) => {
  const phone = deviceClass === "phone";
  await open(page, AFTERNOON);
  await choose(page, "Sölden");
  const link = await avalancheLink(page, phone);
  await expect(link).toHaveAttribute("href", "https://lawinen.report/bulletin/2026-12-01?region=AT-07-20");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener");
  await expect(link).toHaveAttribute("title", "Lawinenbericht für heute (LWD Tirol)");
  if (phone) {
    // Below the settings, between two dividers (DEC-193).
    const entries = page.getByTestId("phone-menu-panel").locator(":scope > *");
    const names = await entries.evaluateAll((nodes) =>
      nodes.map((node) => (node.tagName === "HR" ? "—" : (node.textContent ?? "").trim())),
    );
    const at = names.indexOf("Lawinenbericht für heute");
    expect(names.slice(at - 2, at + 2)).toEqual(["Einstellungen", "—", "Lawinenbericht für heute", "—"]);
    await expect(link.locator("svg")).toBeVisible();
  } else {
    // Behind the favourites, an icon only, named by its tooltip.
    await expect(link).toHaveAccessibleName("Lawinenbericht für heute (LWD Tirol)");
    const order = await page
      .locator('[data-region="location"] .location__bar > *')
      .evaluateAll((nodes) => nodes.map((node) => node.className));
    const favorites = order.findIndex((name) => name.includes("location__favorites"));
    expect(order[favorites + 1]).toContain("location__avalanche");
    const [own, map] = await Promise.all([link.boundingBox(), page.locator(".location__map").boundingBox()]);
    expect(Math.round(own!.height)).toBe(Math.round(map!.height));
    expect(Math.round(own!.width)).toBe(Math.round(map!.width));
  }
  // A click opens the bulletin in a new tab.
  await page
    .context()
    .route("https://lawinen.report/**", (route) => route.fulfill({ body: "<title>Lawinenbericht</title>", contentType: "text/html" }));
  const popup = page.waitForEvent("popup");
  await link.click();
  expect((await popup).url()).toBe("https://lawinen.report/bulletin/2026-12-01?region=AT-07-20");
});

test("18:00: tomorrow's bulletin; Chamonix to Météo-France, Malbun and Hinterglemm to their region, München without link (REQ-922, REQ-943, DEC-194)", async ({
  page,
  deviceClass,
}) => {
  const phone = deviceClass === "phone";
  await open(page, EVENING);
  await choose(page, "Sölden");
  let link = await avalancheLink(page, phone);
  await expect(link).toHaveAttribute("href", "https://lawinen.report/bulletin/2026-12-02?region=AT-07-20");
  await expect(link).toHaveAttribute("title", "Lawinenbericht für morgen (LWD Tirol)");
  await closeMenu(page, phone);

  await choose(page, "Chamonix");
  link = await avalancheLink(page, phone);
  // Météo-France has no address per massif: the page of Mont-Blanc's area (REQ-943).
  await expect(link).toHaveAttribute("href", "https://meteofrance.com/meteo-montagne/alpes-du-nord/risques-avalanche");
  await expect(link).toHaveAttribute("title", /\(Météo-France\)$/);
  await closeMenu(page, phone);

  await choose(page, "Malbun");
  link = await avalancheLink(page, phone);
  await expect(link).toHaveAttribute("href", "https://whiterisk.ch/de/conditions/bulletin?regionId=CH-3311");
  await expect(link).toHaveAttribute("title", "Lawinenbericht für morgen (SLF)");
  await closeMenu(page, phone);

  await choose(page, "Hinterglemm");
  link = await avalancheLink(page, phone);
  await expect(link).toHaveAttribute("href", "https://at-05.lawinen-warnung.eu/bulletin/2026-12-02?language=de&region=AT-05-14");
  await expect(link).toHaveAttribute("title", "Lawinenbericht für morgen (LWD Salzburg)");
  await closeMenu(page, phone);

  await choose(page, "München");
  // The lookup ends without region: the link goes (DEC-194), the menu keeps no empty divider.
  await expect(page.getByTestId("avalanche-link")).toHaveCount(0);
  if (phone) {
    await page.getByTestId("phone-menu").getByRole("button", { name: "Menü" }).click();
    const names = await page
      .getByTestId("phone-menu-panel")
      .locator(":scope > *")
      .evaluateAll((nodes) => nodes.map((node) => (node.tagName === "HR" ? "—" : (node.textContent ?? "").trim())));
    expect(names.filter((name) => name === "—")).toHaveLength(1);
  }
});

test("2 December: Chamonix to Météo-France's last bulletin of 1.12., Garmisch without any file this season no link (REQ-944)", async ({
  page,
  deviceClass,
}) => {
  const phone = deviceClass === "phone";
  // Wednesday, 2 December 2026, 12:00 in the Alps: Météo-France's file of the day holds FR-03 only until 1 December.
  await open(page, Date.UTC(2026, 11, 2, 11));
  await choose(page, "Chamonix");
  const link = await avalancheLink(page, phone);
  await expect(link).toHaveAttribute("title", "Letzter Lawinenbericht vom 1.12. (Météo-France)");
  await expect(link).toHaveAttribute("href", "https://meteofrance.com/meteo-montagne/alpes-du-nord/risques-avalanche");
  await expect(link).toHaveAttribute("target", "_blank");
  if (phone) await expect(link).toHaveText("Letzter Lawinenbericht vom 1.12.");
  else await expect(link).toHaveAccessibleName("Letzter Lawinenbericht vom 1.12. (Météo-France)");
  await closeMenu(page, phone);

  // LWD Bayern has issued nothing since 1 October: the lookup goes back day by day to 1 October, never before.
  const days: string[] = [];
  page.on("request", (request) => {
    const match = /eaws_bulletins\/([\d-]+)\/[\d-]+-DE-BY\.json$/.exec(request.url());
    if (match) days.push(match[1]!);
  });
  await choose(page, "Garmisch");
  await expect.poll(() => days.includes("2026-10-01"), { timeout: 15_000 }).toBe(true);
  await expect(page.getByTestId("avalanche-link")).toHaveCount(0);
  expect([...days].sort()[0]).toBe("2026-10-01");
  if (phone) {
    await page.getByTestId("phone-menu").getByRole("button", { name: "Menü" }).click();
    await expect(page.getByTestId("phone-menu-panel").getByTestId("avalanche-link")).toHaveCount(0);
  }
});

test("18:00: Bormio, on the Euregio's map, opens AINEVA's bulletin of tomorrow for its micro-region on lawinen.report (REQ-942, REQ-946)", async ({
  page,
  deviceClass,
}) => {
  const phone = deviceClass === "phone";
  await open(page, EVENING);
  await choose(page, "Bormio");
  const link = await avalancheLink(page, phone);
  await expect(link).toHaveAttribute("href", "https://lawinen.report/bulletin/2026-12-02?region=IT-25-SO-03");
  await expect(link).toHaveAttribute("title", "Lawinenbericht für morgen (AINEVA Lombardia)");
  await expect(link).toHaveAttribute("target", "_blank");
});

test("18:00: Gran Paradiso on the border of Aosta and Piemonte opens Piemonte's bulletin, the higher level (REQ-947)", async ({
  page,
  deviceClass,
}) => {
  const phone = deviceClass === "phone";
  await open(page, EVENING);
  // Tomorrow's bulletins: Aosta (IT-23-AO-13, where the summit lies) considerable, Piemonte (IT-21-TO-05) high.
  await page.route(/\/eaws_bulletins\/2026-12-02\/2026-12-02-IT-2[13]\.json$/, (route) =>
    route.fulfill({
      body: readFileSync(resolve(BORDER_BULLETINS, new URL(route.request().url()).pathname.split("/").at(-1)!), "utf8"),
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
    }),
  );
  const bulletins: string[] = [];
  page.on("request", (request) => {
    if (request.url().startsWith("https://static.avalanche.report/")) bulletins.push(request.url().split("/").at(-1)!);
  });
  await choose(page, "Gran Paradiso");
  const link = await avalancheLink(page, phone);
  await expect(link).toHaveAttribute("href", "https://bollettini-de.aineva.it/bulletin/2026-12-02?region=IT-21-TO-05");
  await expect(link).toHaveAttribute("title", "Lawinenbericht für morgen (AINEVA Piemonte)");
  await expect(link).toHaveAttribute("target", "_blank");
  // Both services' bulletins were read.
  expect(bulletins).toEqual(expect.arrayContaining(["2026-12-02-IT-23.json", "2026-12-02-IT-21.json"]));
});

test("2 December: Kranjska Gora opens ARSO's bulletin of today for its micro-region on si.lawinen-warnung.eu (REQ-948)", async ({
  page,
  deviceClass,
}) => {
  const phone = deviceClass === "phone";
  // Wednesday, 2 December 2026, 12:00 in the Alps: Slovenia's bulletin of the day (valid until 17:00), none for tomorrow.
  await open(page, Date.UTC(2026, 11, 2, 11));
  await choose(page, "Kranjska Gora");
  const link = await avalancheLink(page, phone);
  await expect(link).toHaveAttribute("href", "https://si.lawinen-warnung.eu/bulletin/2026-12-02?language=de&region=SI-7");
  await expect(link).toHaveAttribute("title", "Lawinenbericht für heute (Slovenija (ARSO))");
  await expect(link).toHaveAttribute("target", "_blank");
});

test("Graupel in Italian opens the Italian site, in Czech the English one (REQ-941)", async ({ page, deviceClass }) => {
  const phone = deviceClass === "phone";
  for (const [language, menu, href] of [
    ["it", "Menu", "https://valanghe.report/bulletin/2026-12-02?region=AT-07-20"],
    ["cs", "Nabídka", "https://avalanche.report/bulletin/2026-12-02?region=AT-07-20"],
  ] as const) {
    await page.addInitScript((value) => window.localStorage.setItem("graupel.language", value), language);
    // The second round reloads the page: Sölden stays the place, only the language changes.
    await open(page, EVENING);
    if (language === "it") await choose(page, "Sölden");
    const link = await avalancheLink(page, phone, menu);
    await expect(link).toHaveAttribute("href", href);
    await expect(link).toHaveAttribute("target", "_blank");
    await closeMenu(page, phone);
  }
});

test("while the lookup runs the link is there but cannot be clicked (REQ-922)", async ({ page, deviceClass }) => {
  const phone = deviceClass === "phone";
  let release = () => {};
  await open(page, EVENING);
  gate = new Promise((done) => (release = done));
  await choose(page, "Sölden");
  const link = await avalancheLink(page, phone);
  await expect(link).toHaveAttribute("aria-disabled", "true");
  await expect(link).not.toHaveAttribute("href", /.*/);
  await expect(link).toHaveAttribute("title", "Lawinenbericht wird gesucht …");
  let opened = false;
  page.on("popup", () => (opened = true));
  await link.click({ force: true });
  release();
  await expect(link).toHaveAttribute("href", "https://lawinen.report/bulletin/2026-12-02?region=AT-07-20");
  await expect(link).not.toHaveAttribute("aria-disabled", /.*/);
  expect(opened).toBe(false);
});
