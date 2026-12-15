// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was
// not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
/**
 * Records the real Open-Meteo answers behind the tests of models whose grid changed (`iconNative.test.ts`,
 * `iconGlobalNative.test.ts`, `gemGrids.test.ts`) and of ICON-D2 with ICON-D2-RUC (`iconD2Ruc.test.ts`): temperature
 * only, run segments on, downloaded with the built library (`pnpm --dir packages/download build` first), plus
 * `meta.json` of the old grids that stopped (fixture key `regular_grid_meta`). Four sets, each in a fixture of its own:
 *
 *   d2-eu   (REQ-769) ICON-D2 in München and ICON-EU in Warschau    icon-native-2026-12-01.json
 *   global  (REQ-926) ICON Global in Nairobi, outside ICON-EU       icon-global-native-2026-12-01.json
 *   gem     (REQ-929) GEM Regional and GEM Global in Iqaluit        gem-grids-2026-12-01.json
 *   ruc     (REQ-930) ICON-D2 in München with ICON-D2-RUC, plus a   icon-d2-ruc-2026-12-02.json
 *                     probe of icon_d2 next to both of its parts
 *
 *   node packages/download/test/fixtures/record-icon-native.mjs [--set d2-eu|global|gem|ruc]
 *       records the set anew (d2-eu by default; about 12 requests, global about 5, gem about 6, ruc about 6)
 *   node packages/download/test/fixtures/record-icon-native.mjs --fill [--set d2-eu|global|gem|ruc]
 *       asks again only for the answers that failed (429, 5xx), at the same URLs; without --set in every fixture
 *
 * `--fill` keeps the time of the recording, so the expectations of the test stay valid; a Single Runs answer for a
 * past run does not change. When the API answers a `meta.json` with 429, the document comes from Open-Meteo's S3 mirror
 * (the same file; the exchange keeps the API URL and names the mirror under `mirror`). In a cloud session Node's fetch
 * needs `NODE_USE_ENV_PROXY=1`.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = new URL("../../../../", import.meta.url);
const META_URL = "https://api.open-meteo.com/data";
const NOTE_TAIL = [
  "Weather data by Open-Meteo.com, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), unchanged.",
  "Written by record-icon-native.mjs; never edit by hand. A status other than 200 is a failed request (429: daily",
  "limit of a shared IP); `node record-icon-native.mjs --fill` asks for those again.",
];
const SETS = {
  "d2-eu": {
    file: "icon-native-2026-12-01.json",
    note: ["REQ-769: answers of Open-Meteo after ICON-D2 and ICON-EU switched to the native ICON grids (2026-11-30)."],
    downloads: [
      [{ name: "München", latitude: 48.137, longitude: 11.576 }, { name: "ICON-D2", id: "icon_d2" }],
      [{ name: "Warschau", latitude: 52.2297, longitude: 21.0122 }, { name: "ICON-EU", id: "icon_eu" }],
    ],
    regularGrids: ["dwd_icon_d2", "dwd_icon_eu"],
  },
  global: {
    file: "icon-global-native-2026-12-01.json",
    note: ["REQ-926: answers of Open-Meteo after ICON Global switched to the native ICON grid (2026-11-30)."],
    downloads: [[{ name: "Nairobi", latitude: -1.2864, longitude: 36.8172 }, { name: "ICON Global", id: "icon_global" }]],
    regularGrids: ["dwd_icon"],
  },
  gem: {
    file: "gem-grids-2026-12-01.json",
    note: [
      "REQ-929: answers of Open-Meteo after ECCC ended the polar-stereographic RDPS grid and the old GDPS path (May",
      "2026): the runs are under cmc_gem_rdps_10km and cmc_gem_gdps_15km.",
    ],
    downloads: [
      [{ name: "Iqaluit", latitude: 63.7494, longitude: -68.5219 }, { name: "GEM Regional", id: "cmc_gem_rdps" }],
      [{ name: "Iqaluit", latitude: 63.7494, longitude: -68.5219 }, { name: "GEM Global", id: "cmc_gem_gdps" }],
    ],
    regularGrids: ["cmc_gem_rdps", "cmc_gem_gdps"],
  },
  // REQ-930: icon_d2 begins with ICON-D2-RUC. The probe asks icon_d2 next to both parts in one request, so the test
  // can tell from which part each value comes.
  ruc: {
    file: "icon-d2-ruc-2026-12-02.json",
    note: ["REQ-930: icon_d2 in München, its first hours from ICON-D2-RUC (dwd_icon_d2_ruc_native), then ICON-D2."],
    downloads: [[{ name: "München", latitude: 48.137, longitude: 11.576 }, { name: "ICON-D2", id: "icon_d2" }]],
    regularGrids: [],
    probes: [
      "https://api.open-meteo.com/v1/forecast?latitude=48.137&longitude=11.576&hourly=temperature_2m" +
        "&models=icon_d2,dwd_icon_d2_ruc_native,dwd_icon_d2_native&forecast_hours=60&timezone=GMT",
    ],
  },
};

const fixturePath = (set) => fileURLToPath(new URL(`./${set.file}`, import.meta.url));
const MIRROR_URL = "https://openmeteo.s3.amazonaws.com/data";

async function fetchOnce(url) {
  const response = await fetch(url);
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  console.log(response.status, url);
  return { url, status: response.status, body };
}

async function get(url) {
  const exchange = await fetchOnce(url);
  if (exchange.status !== 429 || !url.startsWith(`${META_URL}/`) || !url.endsWith("/static/meta.json")) return exchange;
  const mirror = `${MIRROR_URL}/${url.slice(META_URL.length + 1)}`;
  const copy = await fetchOnce(mirror);
  return copy.status === 200 ? { url, status: 200, body: copy.body, mirror } : exchange;
}

const failed = (exchange) => exchange.status === 429 || exchange.status >= 500;

async function fill(set) {
  const fixture = JSON.parse(readFileSync(fixturePath(set), "utf8"));
  for (const list of [fixture.exchanges, fixture.probes ?? []]) {
    for (const [index, exchange] of list.entries()) {
      if (failed(exchange)) list[index] = await get(exchange.url);
    }
  }
  return fixture;
}

async function record(set) {
  const lib = await import(new URL("packages/download/dist/index.js", ROOT).href);
  const load = (file) => JSON.parse(readFileSync(new URL(`model-data/${file}`, ROOT), "utf8"));
  const catalogue = load("model_catalogue.json");
  const registry = load("quantities.json");
  const now = Date.now();
  const exchanges = [];
  const recordingFetch = async (input) => {
    const exchange = await get(String(input));
    exchanges.push(exchange);
    const body = typeof exchange.body === "string" ? exchange.body : JSON.stringify(exchange.body);
    return new Response(body, { status: exchange.status, headers: { "Content-Type": "application/json" } });
  };
  const client = lib.createClient({ fetch: recordingFetch, retryBackoffMs: 0, maxRetries: 0, cache: null });
  for (const [location, model] of set.downloads) {
    const max = lib.findCatalogueModel(model.id, catalogue).max_forecast_hours;
    try {
      await lib.downloadChain(
        client,
        {
          location,
          now,
          timezone: "UTC",
          cloudChain: [],
          chain: [{ ...model, max_forecast_horizon_hours: max }],
          quantities: ["temperature"],
        },
        { catalogue, registry },
      );
    } catch (error) {
      // A failed forecast (429) stays in the exchanges; `--fill` asks for it again.
      console.log(`${model.id} in ${location.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const regular = {};
  for (const path of set.regularGrids) regular[path] = (await get(`${META_URL}/${path}/static/meta.json`)).body;
  const note = [...set.note, ...NOTE_TAIL];
  const fixture = { note, recorded_at: new Date(now).toISOString(), now, regular_grid_meta: regular, exchanges };
  if (set.probes) fixture.probes = await Promise.all(set.probes.map(get));
  return fixture;
}

const at = process.argv.indexOf("--set");
const named = at >= 0 ? process.argv[at + 1] : undefined;
if (named !== undefined && !(named in SETS)) throw new Error(`unknown set ${named}: ${Object.keys(SETS).join(", ")}`);
const filling = process.argv.includes("--fill");
const chosen = named
  ? [named]
  : filling
    ? Object.keys(SETS).filter((name) => existsSync(fixturePath(SETS[name])))
    : ["d2-eu"];
for (const name of chosen) {
  const set = SETS[name];
  const fixture = filling ? await fill(set) : await record(set);
  writeFileSync(fixturePath(set), `${JSON.stringify(fixture, null, 1)}\n`);
  const missing = [...fixture.exchanges, ...(fixture.probes ?? [])].filter(failed).length;
  console.log(`${set.file}: ${missing ? `${missing} answers failed: run again with --fill` : "all answers recorded"}`);
}
