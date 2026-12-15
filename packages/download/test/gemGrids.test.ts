// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was
// not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
// REQ-929: in May 2026 ECCC ended the polar-stereographic RDPS grid and the old GDPS path. The model ids cmc_gem_rdps
// and cmc_gem_gdps stay in the Forecast API, but their metadata stopped at the runs of 26 May 2026; the running runs
// are under cmc_gem_rdps_10km (rotated grid) and cmc_gem_gdps_15km. The run search is replayed from real answers
// recorded on 2026-12-01 in Iqaluit, where the chain starts with GEM Regional (fixtures/gem-grids-2026-12-01.json,
// written by `fixtures/record-icon-native.mjs --set gem`), with the clock at the time of the recording. No network.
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

const fixture = JSON.parse(readFileSync(new URL("./fixtures/gem-grids-2026-12-01.json", import.meta.url), "utf8")) as {
  now: number;
  regular_grid_meta: Record<string, OpenMeteoMeta>;
  exchanges: Exchange[];
};

const IQALUIT = { name: "Iqaluit", latitude: 63.7494, longitude: -68.5219 };
const SINGLE_RUNS = "https://single-runs-api.open-meteo.com/";
const metaUrl = (path: string) => `https://api.open-meteo.com/data/${path}/static/meta.json`;
const recordedMeta = (path: string) => fixture.exchanges.find((e) => e.url === metaUrl(path))!.body as OpenMeteoMeta;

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

async function download(name: string, id: string) {
  const api = replay();
  const result: ForecastResult = await downloadChain(
    createClient({ fetch: api.fetch, retryBackoffMs: 0, maxRetries: 0, cache: null }),
    {
      location: IQALUIT,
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

describe("GEM Regional and GEM Global on the new grids (REQ-929)", () => {
  it("reads the runs from the new paths: the catalogue and the built-in aliases", () => {
    expect(findCatalogueModel("cmc_gem_rdps", catalogue)?.meta_path).toBe("cmc_gem_rdps_10km");
    expect(findCatalogueModel("cmc_gem_gdps", catalogue)?.meta_path).toBe("cmc_gem_gdps_15km");
    expect(findCatalogueModel("cmc_gem_gdps", catalogue)?.ensemble_meta_path).toBe("cmc_gem_geps");
    expect(modelMetaPath("cmc_gem_rdps")).toBe("cmc_gem_rdps_10km");
    expect(modelMetaPath("cmc_gem_gdps")).toBe("cmc_gem_gdps_15km");
  });

  it("the old paths stopped on 26 May 2026; the new ones go on", () => {
    expect(runInfoFromMeta(fixture.regular_grid_meta.cmc_gem_rdps!)).toMatchObject({ init: "2026-05-26T06:00:00Z" });
    expect(runInfoFromMeta(fixture.regular_grid_meta.cmc_gem_gdps!)).toMatchObject({ init: "2026-05-26T00:00:00Z" });
    expect(String(fixture.regular_grid_meta.cmc_gem_rdps!.crs_wkt)).toContain("Stereographic");
    expect(runInfoFromMeta(recordedMeta("cmc_gem_rdps_10km"))).toMatchObject({
      init: "2026-12-01T18:00:00Z",
      available: "2026-12-01T21:24:18Z",
      intervalSeconds: 21600,
      resolutionSeconds: 3600,
    });
    expect(runInfoFromMeta(recordedMeta("cmc_gem_gdps_15km"))).toMatchObject({
      init: "2026-12-01T12:00:00Z",
      available: "2026-12-01T17:52:26Z",
      intervalSeconds: 43200,
      resolutionSeconds: 3600,
    });
    // The new RDPS grid is a rotated lat/lon grid; its BBOX names the first and last grid point in plain latitude and
    // longitude (generator test_domains.py).
    const wkt = String(recordedMeta("cmc_gem_rdps_10km").crs_wkt);
    expect(wkt).toContain("Rotated Lat/Lon");
    expect(wkt).toContain("BBOX[-3.771976,-124.61325,50.039913,32.107147]");
    expect(String(recordedMeta("cmc_gem_gdps_15km").crs_wkt)).toContain("BBOX[-90.0,-180.0,90.0,179.85]");
  });

  it("Iqaluit: the newest run of GEM Regional is the 18 UTC run of 1 December from cmc_gem_rdps_10km", async () => {
    const { result, asked } = await download("GEM Regional", "cmc_gem_rdps");
    expect(asked).toContain(metaUrl("cmc_gem_rdps_10km"));
    expect(asked).not.toContain(metaUrl("cmc_gem_rdps"));
    const rdps = result.availability["GEM Regional"]!;
    expect(rdps).toMatchObject({
      model_id: "cmc_gem_rdps",
      last_run_init_time: "2026-12-01T18:00:00Z",
      last_run_availability_time: "2026-12-01T21:24:18Z",
    });
    expect(rdps.last_run_init_time).not.toBe("2026-05-26T06:00:00Z");
    // The 18 UTC run reaches the end of the data (84 h): no older run is asked.
    expect(asked.filter((url) => url.startsWith(SINGLE_RUNS))).toEqual([]);
    // Every hour from now through 5 December, 06:00 UTC has a value of GEM Regional.
    const values = result.combined.filter((p) => p.timestamp >= "2026-12-01T23:00:00Z" && p.timestamp <= "2026-12-05T06:00:00Z");
    expect(values.length).toBe(80);
    expect(values.every((p) => p.value !== null && p.model === "GEM Regional")).toBe(true);
  });

  it("Iqaluit: the newest run of GEM Global is the 12 UTC run of 1 December from cmc_gem_gdps_15km", async () => {
    const { result, asked } = await download("GEM Global", "cmc_gem_gdps");
    expect(asked).toContain(metaUrl("cmc_gem_gdps_15km"));
    expect(asked).not.toContain(metaUrl("cmc_gem_gdps"));
    const gdps = result.availability["GEM Global"]!;
    expect(gdps).toMatchObject({
      model_id: "cmc_gem_gdps",
      last_run_init_time: "2026-12-01T12:00:00Z",
      last_run_availability_time: "2026-12-01T17:52:26Z",
    });
    expect(gdps.last_run_init_time).not.toBe("2026-05-26T00:00:00Z");
    expect(asked.filter((url) => url.startsWith(SINGLE_RUNS))).toEqual([]);
    // 240 hours after 12 UTC: values through 11 December, 12:00 UTC.
    const values = result.combined.filter((p) => p.timestamp >= "2026-12-01T23:00:00Z" && p.timestamp <= "2026-12-11T12:00:00Z");
    expect(values.length).toBe(230);
    expect(values.every((p) => p.value !== null && p.model === "GEM Global")).toBe(true);
  });
});
