// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * ICON-D2 with ICON-D2-RUC (REQ-930): in Central Europe Open-Meteo fills icon_d2 first from ICON-D2-RUC (a run every
 * hour, 27 hours long), then from ICON-D2. At a place in Germany (München) ICON-D2's model header is split: the first
 * part, the hours from ICON-D2-RUC, is called RUC and carries ICON-D2's info button, the second is ICON-D2 (REQ-939).
 * The info popover names the ICON-D2-RUC run first, up to the end of its data, then the ICON-D2 run, as the values
 * come. In every device class (REQ-745), in the card and on the whole screen.
 *
 * The `meta.json` documents are the ones recorded for the download library's test
 * (packages/download/test/fixtures/icon-d2-ruc-2026-12-02.json, whose probe shows which run each value comes from);
 * the clock stands at the time of that recording.
 */
import { readFileSync } from "node:fs";
import type { Route } from "@playwright/test";
import { expect, onlyIn, test, type Page } from "./fixtures.ts";
import { fakeForecast } from "./openMeteo.ts";

const APP = "http://localhost:4175/";
const HOUR_MS = 3_600_000;
const RECORDING = JSON.parse(
  readFileSync(new URL("../../../packages/download/test/fixtures/icon-d2-ruc-2026-12-02.json", import.meta.url), "utf8"),
) as { now: number; exchanges: { url: string; status: number; body: unknown }[] };
const FIXED_NOW = RECORDING.now;
const NOW_HOUR = Math.floor(FIXED_NOW / HOUR_MS) * HOUR_MS;
const MUNICH = { name: "München", lat: 48.137, lon: 11.576, elevation: 519 };

interface Meta {
  last_run_initialisation_time: number;
  data_end_time: number;
}

/** Recorded `meta.json` by data path. */
const META: Record<string, unknown> = {};
for (const exchange of RECORDING.exchanges) {
  const path = /\/data\/([^/]+)\/static\/meta\.json$/.exec(exchange.url)?.[1];
  if (path && exchange.status === 200) META[path] = exchange.body;
}
const RUC = META.dwd_icon_d2_ruc_native as Meta;
const ICON = META.dwd_icon_d2_native as Meta;
/** icon_d2 has values up to the end of the ICON-D2 run, as in the recorded answer. */
const D2_HOURS = (ICON.data_end_time * 1000 - NOW_HOUR) / HOUR_MS;

/** A time as the popover writes it in British English and UTC. */
const format = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});
const time = (seconds: number) => format.format(seconds * 1000);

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

interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** The model headers of the chart, in drawing order, measured on the page. */
function headers(page: Page): Promise<{ model: string; label: string; shape: Rect; text: Rect }[]> {
  return chart(page)
    .locator('[data-testid="model-label-segment"]')
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = (element: Element | null) => {
          const box = element!.getBoundingClientRect();
          return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
        };
        const label = node.querySelector('[data-testid="model-header-label"]');
        return {
          model: node.getAttribute("data-model") ?? "",
          label: label?.textContent ?? "",
          shape: rect(node.querySelector('[data-testid="model-header-shape"]')),
          text: rect(label),
        };
      }),
    );
}

test("München: the ICON-D2 header is split into RUC and ICON-D2; RUC's info button opens the popover with both runs", async ({
  page,
}, testInfo) => {
  // REQ-939: the first part, the hours from ICON-D2-RUC, is called RUC and carries ICON-D2's info button, on the desktop
  // with the weather chain hidden (REQ-643) as on a phone or a tablet (REQ-820); the second part is ICON-D2.
  await page.goto(APP);
  await expect(chart(page)).toBeVisible();
  await expect(page.getByTestId("forecast-loading")).toHaveCount(0);
  await expect.poll(async () => (await headers(page)).map((header) => header.model).slice(0, 2)).toEqual(["RUC", "ICON-D2"]);
  expect(metaPaths).toContain("dwd_icon_d2_ruc_native");
  expect(metaPaths).toContain("dwd_icon_d2_native");

  // RUC first, then ICON-D2 (one part each); no header names ICON-D2-RUC. RUC is the wider part.
  const drawn = await headers(page);
  const [ruc, d2] = drawn;
  expect(ruc!.label).toBe("RUC");
  expect(d2!.label).toBe("ICON-D2");
  expect(drawn.filter((header) => header.model === "RUC" || header.model === "ICON-D2")).toHaveLength(2);
  for (const header of drawn) expect(header.label).not.toContain("ICON-D2-RUC");
  expect(ruc!.shape.right - ruc!.shape.left).toBeGreaterThan(d2!.shape.right - d2!.shape.left);
  expect(d2!.shape.left).toBeCloseTo(ruc!.shape.right, 0);

  // One info button for ICON-D2, in the part RUC: right of its name, inside its header; none in the part ICON-D2.
  const items = meteogram(page).locator('.model-header-info__item[data-model="ICON-D2"]');
  await expect(items).toHaveCount(1);
  const info = items.getByTestId("model-header-info-button");
  await expect(info).toBeVisible();
  const button = (await info.boundingBox())!;
  expect(button.x).toBeGreaterThanOrEqual(ruc!.text.right);
  expect(button.x + button.width).toBeLessThanOrEqual(ruc!.shape.right + 0.5);
  expect(button.y).toBeGreaterThanOrEqual(ruc!.shape.top - 0.5);
  expect(button.y + button.height).toBeLessThanOrEqual(ruc!.shape.bottom + 0.5);
  await expect(meteogram(page).locator('.model-header-info__item[data-model="RUC"]')).toHaveCount(0);
  await expect(info).toHaveAttribute("aria-label", "Details for ICON-D2");
  await meteogram(page).screenshot({ path: testInfo.outputPath("icon-d2-ruc-header.png") });

  await info.click();
  const popover = page.getByTestId("model-info-popover");
  await expect(popover).toBeVisible();
  // The popover of ICON-D2 (the model of the chain), naming both runs.
  await expect(popover.getByTestId("model-info-title").locator("strong")).toHaveText("ICON-D2");
  const runs = popover.getByTestId("model-info-main-runs").locator(".model-info__run");
  const rucEnd = time(RUC.data_end_time);
  await expect(runs).toHaveText([
    `${time(RUC.last_run_initialisation_time)} · ICON-D2-RUC, 27 h run, until ${rucEnd}`,
    `+ ${time(ICON.last_run_initialisation_time)} · ICON-D2, 48 h run, ${rucEnd} – ${time(ICON.data_end_time)}`,
  ]);
  await expect(popover.getByTestId("model-info-explanation")).toContainText(
    `Open-Meteo fills the first hours of ICON-D2 with ICON-D2-RUC, which is computed anew every hour: its latest run (${time(RUC.last_run_initialisation_time)}) delivers the values until ${rucEnd}.`,
  );
  await page.screenshot({ path: testInfo.outputPath("icon-d2-ruc-popover.png") });
});

test.describe("on the whole screen", () => {
  // A phone opens the view by turning, which sets the window's size (model-header-info.spec.ts covers its buttons).
  onlyIn(["desktop", "tablet"], "the full-screen button; a phone opens the view by turning");

  test("RUC and ICON-D2 with ICON-D2's info button in RUC (REQ-939)", async ({ page }, testInfo) => {
    await page.goto(APP);
    await expect(chart(page)).toBeVisible();
    await expect.poll(async () => (await headers(page)).map((header) => header.model).slice(0, 2)).toEqual(["RUC", "ICON-D2"]);
    await page.getByTestId("meteogram-fullscreen-open").click();
    const dialog = page.getByRole("dialog", { name: "Meteogram (full screen)" });
    const svg = dialog.locator('svg[data-render-mode="fullscreen"]');
    await expect(svg).toBeVisible();
    const labels = svg.locator('[data-testid="model-label-segment"] [data-testid="model-header-label"]');
    await expect.poll(async () => (await labels.allTextContents()).slice(0, 2)).toEqual(["RUC", "ICON-D2"]);
    const ruc = (await svg.locator('[data-testid="model-label-segment"][data-model="RUC"] [data-testid="model-header-shape"]').boundingBox())!;
    const info = dialog.locator('.model-header-info__item[data-model="ICON-D2"]').getByTestId("model-header-info-button");
    await expect(info).toHaveCount(1);
    const button = (await info.boundingBox())!;
    expect(button.x).toBeGreaterThanOrEqual(ruc.x);
    expect(button.x + button.width).toBeLessThanOrEqual(ruc.x + ruc.width + 0.5);
    await info.click();
    const popover = page.getByTestId("model-info-popover");
    await expect(popover.getByTestId("model-info-title").locator("strong")).toHaveText("ICON-D2");
    await expect(popover.getByTestId("model-info-main-runs").locator(".model-info__run")).toHaveCount(2);
    await page.screenshot({ path: testInfo.outputPath("icon-d2-ruc-fullscreen.png") });
  });
});
