// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was
// not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
// REQ-926: since 2026-11-30 Open-Meteo serves ICON Global from the native ICON grid, like ICON-D2 and ICON-EU
// (REQ-769). The model id icon_global stays; the run metadata moved to dwd_icon_global_native, while dwd_icon stopped
// at the last run of the regular grid (30 November, 12 UTC). The run search is replayed from real answers recorded on
// 2026-12-01 in Nairobi, outside ICON-EU (fixtures/icon-global-native-2026-12-01.json, written by
// `fixtures/record-icon-native.mjs --set global`), with the clock at the time of the recording. No network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createClient,
  downloadChain,
  findCatalogueModel,
  modelMetaPath,
  runInfoFromMeta,
  type FetchLike,
  type ForecastResult,
  type OpenMeteoMeta,
} from "../src/index";
import { catalogue, registry } from "./modelData";

interface Exchange {
  url: string;
  status: number;
  body: unknown;
}

const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/icon-global-native-2026-12-01.json", import.meta.url), "utf8"),
) as { now: number; regular_grid_meta: Record<string, OpenMeteoMeta>; exchanges: Exchange[] };

const NAIROBI = { name: "Nairobi", latitude: -1.2864, longitude: 36.8172 };
const SINGLE_RUNS = "https://single-runs-api.open-meteo.com/";
const metaUrl = (path: string) => `https://api.open-meteo.com/data/${path}/static/meta.json`;
const singleRuns = (asked: string[]) => asked.filter((url) => url.startsWith(SINGLE_RUNS));
const nativeMeta = () => fixture.exchanges.find((e) => e.url === metaUrl("dwd_icon_global_native"))!.body as OpenMeteoMeta;
/** The recorded Single Runs answer for the 12 UTC run of 1 December. */
const run12 = () => fixture.exchanges.find((e) => e.url.startsWith(SINGLE_RUNS) && e.url.includes("run=2026-12-01T12%3A00"));

/** The recorded answer of every URL, or the one in `override`; any other request fails the test. */
function replay(override: Record<string, Exchange> = {}) {
  const asked: string[] = [];
  const fetch: FetchLike = async (input) => {
    const url = String(input);
    asked.push(url);
    const exchange = override[url] ?? fixture.exchanges.find((e) => e.url === url);
    if (!exchange) throw new Error(`not recorded: ${url}`);
    const body = typeof exchange.body === "string" ? exchange.body : JSON.stringify(exchange.body);
    return new Response(body, { status: exchange.status, headers: { "Content-Type": "application/json" } });
  };
  return { fetch, asked };
}

async function download(override?: Record<string, Exchange>) {
  const api = replay(override);
  const result: ForecastResult = await downloadChain(
    createClient({ fetch: api.fetch, retryBackoffMs: 0, maxRetries: 0, cache: null }),
    {
      location: NAIROBI,
      now: fixture.now,
      timezone: "UTC",
      cloudChain: [],
      chain: [
        {
          name: "ICON Global",
          id: "icon_global",
          max_forecast_horizon_hours: findCatalogueModel("icon_global", catalogue)?.max_forecast_hours ?? undefined,
        },
      ],
      quantities: ["temperature"],
    },
    { catalogue, registry },
  );
  return { result, asked: api.asked };
}

/**
 * A Single Runs answer for the 12 UTC run as Open-Meteo gives it for a 180-hour run (00 and 12 UTC): values from the
 * run's start through 9 December, 00:00 UTC, null in the hours asked beyond.
 */
function syntheticRun12(url: string): Exchange {
  const params = new URL(url).searchParams;
  const start = Date.UTC(2026, 11, 1, 12);
  const hours = Number(params.get("forecast_hours"));
  const time: string[] = [];
  const temperature: (number | null)[] = [];
  for (let h = 0; h < hours; h += 1) {
    time.push(new Date(start + h * 3_600_000).toISOString().slice(0, 16));
    temperature.push(h <= 180 ? 20 + Math.sin(h / 4) : null);
  }
  return { url, status: 200, body: { hourly: { time, temperature_2m: temperature } } };
}

const SEGMENTS_18_AND_12 = [
  { run_init_time: "2026-12-01T18:00:00Z", valid_from: null, valid_until: "2026-12-06T19:00:00Z", run_length_hours: 120 },
  { run_init_time: "2026-12-01T12:00:00Z", valid_from: "2026-12-06T19:00:00Z", valid_until: null, run_length_hours: 180 },
];

describe("ICON Global on the native ICON grid (REQ-926)", () => {
  it("reads the runs from the native metadata: the catalogue and the built-in alias", () => {
    expect(findCatalogueModel("icon_global", catalogue)?.meta_path).toBe("dwd_icon_global_native");
    expect(findCatalogueModel("icon_global", catalogue)?.max_forecast_hours).toBe(180);
    expect(modelMetaPath("icon_global")).toBe("dwd_icon_global_native");
  });

  it("dwd_icon stopped at the run of 30 November, 12 UTC; the native metadata goes on", () => {
    const regular = fixture.regular_grid_meta.dwd_icon!;
    expect(runInfoFromMeta(regular)).toMatchObject({ init: "2026-11-30T12:00:00Z", available: "2026-11-30T16:01:57Z" });
    // The regular grid is global: the domain of ICON Global stays "global" (generator test_domains.py).
    expect(String(regular.crs_wkt)).toContain("BBOX[-90.0,-180.0,90.0,179.75]");
    expect(runInfoFromMeta(nativeMeta())).toMatchObject({
      init: "2026-12-01T18:00:00Z",
      available: "2026-12-01T21:39:23Z",
      intervalSeconds: 21600,
      resolutionSeconds: 3600,
    });
    // The native grid names no rectangle in its crs_wkt.
    expect(String(nativeMeta().crs_wkt)).toContain("ICON Native Grid");
    expect(String(nativeMeta().crs_wkt)).not.toContain("BBOX");
  });

  it("Nairobi: the newest run is the native 18 UTC run of 1 December, the search asks for the 12 UTC run", async () => {
    const { result, asked } = await download();
    expect(asked).toContain(metaUrl("dwd_icon_global_native"));
    expect(asked).not.toContain(metaUrl("dwd_icon"));
    const icon = result.availability["ICON Global"]!;
    expect(icon).toMatchObject({
      model_id: "icon_global",
      last_run_init_time: "2026-12-01T18:00:00Z",
      last_run_availability_time: "2026-12-01T21:39:23Z",
    });
    expect(icon.last_run_init_time).not.toBe("2026-11-30T12:00:00Z");
    // The 18 UTC run covers 120 h; the data ends 180 h after 12 UTC, so the search asks for that run first.
    const runs = singleRuns(asked).map((url) => Object.fromEntries(new URL(url).searchParams));
    expect(runs[0]).toMatchObject({ models: "icon_global", run: "2026-12-01T12:00", forecast_hours: "182" });
    // Every hour up to the end of the 12 UTC run has a value of ICON Global.
    const values = result.combined.filter((p) => p.timestamp >= "2026-12-01T23:00:00Z" && p.timestamp <= "2026-12-09T00:00:00Z");
    expect(values.length).toBe(170);
    expect(values.every((p) => p.value !== null && p.model === "ICON Global")).toBe(true);
  });

  it("Nairobi: run segments 18 UTC (120 h) and 12 UTC (180 h) with a Single Runs answer of the 12 UTC run", async () => {
    // The recorded Single Runs answers are 429 (daily limit) until `--fill`; a synthetic answer of the 12 UTC run checks
    // how the search puts the recorded forecast together.
    const url = run12()!.url;
    const { result, asked } = await download({ [url]: syntheticRun12(url) });
    expect(singleRuns(asked)).toEqual([url]);
    const icon = result.availability["ICON Global"]!;
    expect(icon.run_segments).toEqual(SEGMENTS_18_AND_12);
    expect(icon.data_end_run_init_time).toBe("2026-12-01T12:00:00Z");
    expect(icon.last_run_init_time).toBe("2026-12-01T18:00:00Z");
  });

  // On 2026-12-01 the Single Runs API answered the cloud's shared IP with 429 (daily limit). Once
  // `record-icon-native.mjs --fill` has added the answer, this test checks the run segments from it.
  it.skipIf(run12()?.status !== 200)("Nairobi: run segments from the recorded 12 UTC run", async () => {
    const { result } = await download();
    expect(result.availability["ICON Global"]?.run_segments).toEqual(SEGMENTS_18_AND_12);
    expect(result.availability["ICON Global"]?.data_end_run_init_time).toBe("2026-12-01T12:00:00Z");
  });
});
