// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was
// not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
// REQ-769: since 2026-11-30 Open-Meteo serves ICON-D2 and ICON-EU from the native ICON grids. The model ids stay; the
// run metadata moved to dwd_icon_d2_native and dwd_icon_eu_native, while dwd_icon_d2 and dwd_icon_eu stopped at the
// last run of the regular grid. The run search is replayed from real answers recorded on 2026-12-01
// (fixtures/icon-native-2026-12-01.json, written by fixtures/record-icon-native.mjs). No network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createClient,
  downloadChain,
  findCatalogueModel,
  modelMetaPath,
  resolveAutoChain,
  runInfoFromMeta,
  type FetchLike,
  type ForecastResult,
  type OpenMeteoMeta,
} from "../src/index";
import { catalogue, registry, resolverData } from "./modelData";

interface Exchange {
  url: string;
  status: number;
  body: unknown;
}

const fixture = JSON.parse(readFileSync(new URL("./fixtures/icon-native-2026-12-01.json", import.meta.url), "utf8")) as {
  now: number;
  regular_grid_meta: Record<string, OpenMeteoMeta>;
  exchanges: Exchange[];
};

/** The recorded answer of every URL; any other request fails the test. */
function replay() {
  const asked: string[] = [];
  const fetch: FetchLike = async (input) => {
    const url = String(input);
    asked.push(url);
    const exchange = fixture.exchanges.find((e) => e.url === url);
    if (!exchange) throw new Error(`not recorded: ${url}`);
    const body = typeof exchange.body === "string" ? exchange.body : JSON.stringify(exchange.body);
    return new Response(body, { status: exchange.status, headers: { "Content-Type": "application/json" } });
  };
  return { fetch, asked };
}

async function download(location: { name: string; latitude: number; longitude: number }, id: string, name: string) {
  const api = replay();
  const result: ForecastResult = await downloadChain(
    createClient({ fetch: api.fetch, retryBackoffMs: 0, maxRetries: 0, cache: null }),
    {
      location,
      now: fixture.now,
      timezone: "UTC",
      cloudChain: [],
      chain: [{ name, id, max_forecast_horizon_hours: findCatalogueModel(id, catalogue)?.max_forecast_hours ?? undefined }],
      quantities: ["temperature"],
    },
    { catalogue, registry },
  );
  return { result, asked: api.asked };
}

const MUNICH = { name: "München", latitude: 48.137, longitude: 11.576 };
const WARSAW = { name: "Warschau", latitude: 52.2297, longitude: 21.0122 };
const metaUrl = (path: string) => `https://api.open-meteo.com/data/${path}/static/meta.json`;
const singleRuns = (asked: string[]) => asked.filter((url) => url.startsWith("https://single-runs-api.open-meteo.com/"));
const singleRunOfEu = () =>
  fixture.exchanges.find((e) => e.url.startsWith("https://single-runs-api.open-meteo.com/") && e.url.includes("models=icon_eu"));

describe("ICON-D2 and ICON-EU on the native ICON grids (REQ-769)", () => {
  it("reads the runs from the native metadata: the catalogue and the built-in aliases", () => {
    expect(findCatalogueModel("icon_d2", catalogue)?.meta_path).toBe("dwd_icon_d2_native");
    expect(findCatalogueModel("icon_eu", catalogue)?.meta_path).toBe("dwd_icon_eu_native");
    expect(modelMetaPath("icon_d2")).toBe("dwd_icon_d2_native");
    expect(modelMetaPath("icon_eu")).toBe("dwd_icon_eu_native");
  });

  it("the regular-grid metadata stopped at the last run of 30 November, the native one goes on", () => {
    const regular = fixture.regular_grid_meta;
    expect(runInfoFromMeta(regular.dwd_icon_d2!).init).toBe("2026-11-30T15:00:00Z");
    expect(runInfoFromMeta(regular.dwd_icon_eu!).init).toBe("2026-11-30T12:00:00Z");
    const native = (path: string) =>
      fixture.exchanges.find((e) => e.url === metaUrl(path))!.body as OpenMeteoMeta;
    expect(runInfoFromMeta(native("dwd_icon_d2_native"))).toMatchObject({
      init: "2026-12-01T18:00:00Z",
      intervalSeconds: 10800,
      resolutionSeconds: 3600,
    });
    expect(runInfoFromMeta(native("dwd_icon_eu_native"))).toMatchObject({
      init: "2026-12-01T15:00:00Z",
      intervalSeconds: 10800,
      resolutionSeconds: 3600,
    });
    // The native grid names no rectangle in its crs_wkt.
    expect(String(native("dwd_icon_d2_native").crs_wkt)).toContain("ICON Native Grid");
    expect(String(native("dwd_icon_d2_native").crs_wkt)).not.toContain("BBOX");
  });

  it("ICON-D2 in München: the newest native run explains the whole series, no Single Runs request", async () => {
    const { result, asked } = await download(MUNICH, "icon_d2", "ICON-D2");
    expect(asked).toContain(metaUrl("dwd_icon_d2_native"));
    expect(asked).not.toContain(metaUrl("dwd_icon_d2"));
    expect(singleRuns(asked)).toEqual([]);
    const icon = result.availability["ICON-D2"]!;
    expect(icon).toMatchObject({
      model_id: "icon_d2",
      last_run_init_time: "2026-12-01T18:00:00Z",
      last_run_availability_time: "2026-12-01T19:09:17Z",
      valid_until: "2026-12-03T19:00:00Z",
    });
    expect(icon.run_segments).toEqual([
      { run_init_time: "2026-12-01T18:00:00Z", valid_from: null, valid_until: null, run_length_hours: 48 },
    ]);
    // Every hour up to the end of the 18 UTC run has a value: the chart is complete.
    const values = result.combined.filter((p) => p.timestamp <= "2026-12-03T18:00:00Z");
    expect(values.length).toBeGreaterThan(90);
    expect(values.every((p) => p.value !== null && p.model === "ICON-D2")).toBe(true);
  });

  it("ICON-EU in Warschau: the newest native run is a short one, the search asks for the 12 UTC run", async () => {
    const { result, asked } = await download(WARSAW, "icon_eu", "ICON-EU");
    expect(asked).toContain(metaUrl("dwd_icon_eu_native"));
    expect(asked).not.toContain(metaUrl("dwd_icon_eu"));
    expect(result.availability["ICON-EU"]).toMatchObject({
      model_id: "icon_eu",
      last_run_init_time: "2026-12-01T15:00:00Z",
      last_run_availability_time: "2026-12-01T17:49:05Z",
      valid_until: "2026-12-06T13:00:00Z",
    });
    // The 15 UTC run covers 30 h; the data ends 120 h after 12 UTC, so the search asks for that run first.
    const runs = singleRuns(asked).map((url) => Object.fromEntries(new URL(url).searchParams));
    expect(runs[0]).toMatchObject({ models: "icon_eu", run: "2026-12-01T12:00", forecast_hours: "122" });
    const values = result.combined.filter((p) => p.timestamp <= "2026-12-06T12:00:00Z");
    expect(values.every((p) => p.value !== null && p.model === "ICON-EU")).toBe(true);
  });

  // On 2026-12-01 the Single Runs API answered the cloud's shared IP with 429 (daily limit). Once
  // `record-icon-native.mjs --fill` has added the answer, this test checks the run segments from it.
  it.skipIf(singleRunOfEu()?.status !== 200)("ICON-EU in Warschau: run segments from the recorded 12 UTC run", async () => {
    const { result } = await download(WARSAW, "icon_eu", "ICON-EU");
    expect(result.availability["ICON-EU"]?.run_segments).toEqual([
      {
        run_init_time: "2026-12-01T15:00:00Z",
        valid_from: null,
        valid_until: "2026-12-02T22:00:00Z",
        run_length_hours: 30,
      },
      { run_init_time: "2026-12-01T12:00:00Z", valid_from: "2026-12-02T22:00:00Z", valid_until: null, run_length_hours: 120 },
    ]);
    expect(result.availability["ICON-EU"]?.data_end_run_init_time).toBe("2026-12-01T12:00:00Z");
  });

  it.each([
    ["München", 48.137, 11.576, ["icon_d2", "icon_eu", "ecmwf_ifs"], ["icon_d2", "icon_eu", "ecmwf_ifs025"]],
    ["Hamburg", 53.551, 9.994, ["icon_d2", "icon_eu", "ecmwf_ifs"], ["icon_d2", "icon_eu", "ecmwf_ifs025"]],
    ["Innsbruck", 47.2692, 11.4041, ["geosphere_claef_austria", "icon_eu", "ecmwf_ifs"], ["icon_d2", "icon_eu", "ecmwf_ifs025"]],
    // Warschau lies outside ICON-D2 (the API answers "No data" there): ICON-EU leads the cloud chain.
    ["Warschau", 52.2297, 21.0122, ["dmi_harmonie_arome_europe", "icon_eu", "ecmwf_ifs"], ["icon_eu", "ecmwf_ifs025"]],
  ])("keeps the chains of %s", (_name, lat, lon, main, cloud) => {
    const resolved = resolveAutoChain(lat, lon, resolverData);
    expect(resolved.main_chain_ids).toEqual(main);
    expect(resolved.cloud_chain_ids).toEqual(cloud);
  });
});
