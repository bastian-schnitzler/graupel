// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was
// not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
// REQ-930: in Central Europe Open-Meteo fills icon_d2 first from ICON-D2-RUC (a run every hour, 27 hours long) and only
// then from ICON-D2 (every 3 hours, 48 hours). The run segments name the run each value comes from: ICON-D2-RUC with its
// hourly run, then ICON-D2 with its own run. The metadata of ICON-D2-RUC lies under dwd_icon_d2_ruc_native.
//
// Two kinds of answers, no network: the metadata seen on 2026-12-01 at 23:31 UTC in a fake Open-Meteo, and the answers
// recorded by `fixtures/record-icon-native.mjs --set ruc` (fixtures/icon-d2-ruc-2026-12-02.json), whose probe asks
// icon_d2 next to both of its parts in one request.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  HOUR_MS,
  canonicalTimestamp,
  createClient,
  downloadChain,
  findCatalogueModel,
  normalizeTimestamp,
  rapidUpdateCycle,
  runInfoFromMeta,
  withRapidUpdateCycle,
  type FetchLike,
  type ForecastResult,
  type OpenMeteoMeta,
  type RunSegment,
} from "../src/index";
import { fakeOpenMeteo, hourlyAnswer, json, windowStart, type FakeApi, type FakeHandlers } from "./fakeOpenMeteo";
import { catalogue, registry } from "./modelData";

interface Exchange {
  url: string;
  status: number;
  body: unknown;
}

const MUNICH = { name: "München", latitude: 48.137, longitude: 11.576 };
const metaUrl = (path: string) => `https://api.open-meteo.com/data/${path}/static/meta.json`;
const ICON_D2 = { name: "ICON-D2", id: "icon_d2", max_forecast_horizon_hours: 48 };
const CYCLE = rapidUpdateCycle("icon_d2")!;

/** Metadata as Open-Meteo served it on 2026-12-01, 23:31 UTC. */
const SEEN = {
  now: Date.UTC(2026, 11, 1, 23, 31),
  ruc: {
    last_run_initialisation_time: Date.UTC(2026, 11, 1, 22) / 1000,
    last_run_availability_time: 1796165044,
    data_end_time: Date.UTC(2026, 11, 3, 2) / 1000,
    update_interval_seconds: 3600,
    temporal_resolution_seconds: 3600,
  },
  native: {
    last_run_initialisation_time: Date.UTC(2026, 11, 1, 21) / 1000,
    last_run_availability_time: 1796162962,
    data_end_time: Date.UTC(2026, 11, 3, 22) / 1000,
    update_interval_seconds: 10800,
    temporal_resolution_seconds: 3600,
  },
} satisfies { now: number; ruc: OpenMeteoMeta; native: OpenMeteoMeta };

/** icon_d2 with values up to the end of the ICON-D2 run, as the API answers. */
function fakeIconD2(meta: FakeHandlers["meta"], now = SEEN.now): FakeApi {
  const nowHour = Math.floor(now / HOUR_MS) * HOUR_MS;
  const end = SEEN.native.data_end_time * 1000;
  return fakeOpenMeteo({
    meta,
    forecast: (call) => {
      const { start, count } = windowStart(call, nowHour);
      return hourlyAnswer(call.hourly, start, count, (_v, i, t) => (t < end ? i / 10 : null));
    },
  });
}

async function download(fetch: FetchLike, now: number): Promise<ForecastResult> {
  return downloadChain(
    createClient({ fetch, retryBackoffMs: 0, maxRetries: 0, cache: null }),
    { location: MUNICH, now, timezone: "UTC", cloudChain: [], chain: [ICON_D2], quantities: ["temperature"] },
    { catalogue, registry },
  );
}

describe("ICON-D2 with ICON-D2-RUC: run segments (REQ-930)", () => {
  it("knows the rapid update cycle of icon_d2 and nothing for other models", () => {
    expect(CYCLE).toEqual({ metaPath: "dwd_icon_d2_ruc_native", name: "ICON-D2-RUC", modelName: "ICON-D2" });
    expect(rapidUpdateCycle("icon_eu")).toBeNull();
    expect(rapidUpdateCycle("icon_d2_ruc")).toBeNull();
    // The catalogue keeps ICON-D2 as it is: same id, same metadata, 48 hours.
    expect(findCatalogueModel("icon_d2", catalogue)).toMatchObject({ meta_path: "dwd_icon_d2_native", max_forecast_hours: 48 });
  });

  it("München: first the hourly ICON-D2-RUC run up to its end, then the ICON-D2 run", async () => {
    const api = fakeIconD2({ dwd_icon_d2_native: SEEN.native, dwd_icon_d2_ruc_native: SEEN.ruc });
    const result = await download(api.fetch, SEEN.now);
    expect(api.ofKind("meta").map((call) => call.model)).toContain("dwd_icon_d2_ruc_native");
    expect(api.ofKind("single_run")).toEqual([]);
    const availability = result.availability["ICON-D2"]!;
    expect(availability.run_segments).toEqual([
      {
        run_init_time: "2026-12-01T22:00:00Z",
        valid_from: null,
        valid_until: "2026-12-03T02:00:00Z",
        run_length_hours: 27,
        model_name: "ICON-D2-RUC",
      },
      {
        run_init_time: "2026-12-01T21:00:00Z",
        valid_from: "2026-12-03T02:00:00Z",
        valid_until: null,
        run_length_hours: 48,
        model_name: "ICON-D2",
      },
    ]);
    // The chain carries the same segments for the meteogram (hover); the model keeps its name and its own run.
    expect(result.chain[0]).toMatchObject({ model: "ICON-D2", runSegments: availability.run_segments });
    expect(availability).toMatchObject({ last_run_init_time: "2026-12-01T21:00:00Z", data_end_run_init_time: "2026-12-01T21:00:00Z" });
    expect(result.warnings.filter((w) => w.includes("run metadata"))).toEqual([]);
  });

  it("without the ICON-D2-RUC metadata only the ICON-D2 run; a failing request is reported", async () => {
    const onlyIcon = [{ run_init_time: "2026-12-01T21:00:00Z", valid_from: null, valid_until: null, run_length_hours: 48 }];
    const missing = await download(fakeIconD2({ dwd_icon_d2_native: SEEN.native }).fetch, SEEN.now);
    expect(missing.availability["ICON-D2"]?.run_segments).toEqual(onlyIcon);
    const api = fakeIconD2((call) =>
      call.model === "dwd_icon_d2_ruc_native" ? json({ error: true, reason: "Unavailable" }, 503) : SEEN.native,
    );
    const result = await download(api.fetch, SEEN.now);
    expect(result.availability["ICON-D2"]?.run_segments).toEqual(onlyIcon);
    expect(result.warnings.filter((w) => w.includes("dwd_icon_d2_ruc_native"))).toHaveLength(1);
  });

  it("ICON-D2-RUC metadata stuck before now leaves the ICON-D2 runs alone", () => {
    const segments: RunSegment[] = [
      { run_init_time: "2026-12-01T21:00:00Z", valid_from: null, valid_until: null, run_length_hours: 48 },
    ];
    const stuck = runInfoFromMeta({ ...SEEN.ruc, data_end_time: Date.UTC(2026, 11, 1, 23) / 1000 });
    expect(withRapidUpdateCycle(segments, CYCLE, stuck, Date.UTC(2026, 11, 3, 22), SEEN.now)).toBe(segments);
    expect(withRapidUpdateCycle(segments, CYCLE, runInfoFromMeta({}), Date.UTC(2026, 11, 3, 22), SEEN.now)).toBe(segments);
    expect(withRapidUpdateCycle([], CYCLE, runInfoFromMeta(SEEN.ruc), Date.UTC(2026, 11, 3, 22), SEEN.now)).toEqual([]);
  });

  it("an older ICON-D2 run inside the ICON-D2-RUC hours drops out, a later one keeps its start", () => {
    const segments: RunSegment[] = [
      { run_init_time: "2026-12-01T21:00:00Z", valid_from: null, valid_until: "2026-12-02T12:00:00Z", run_length_hours: 15 },
      { run_init_time: "2026-12-01T18:00:00Z", valid_from: "2026-12-02T12:00:00Z", valid_until: "2026-12-03T05:00:00Z", run_length_hours: 34 },
      { run_init_time: "2026-12-01T15:00:00Z", valid_from: "2026-12-03T05:00:00Z", valid_until: null, run_length_hours: 48 },
    ];
    const info = runInfoFromMeta(SEEN.ruc);
    expect(withRapidUpdateCycle(segments, CYCLE, info, Date.UTC(2026, 11, 3, 16), SEEN.now)).toEqual([
      { run_init_time: "2026-12-01T22:00:00Z", valid_from: null, valid_until: "2026-12-03T02:00:00Z", run_length_hours: 27, model_name: "ICON-D2-RUC" },
      { run_init_time: "2026-12-01T18:00:00Z", valid_from: "2026-12-03T02:00:00Z", valid_until: "2026-12-03T05:00:00Z", run_length_hours: 34, model_name: "ICON-D2" },
      { run_init_time: "2026-12-01T15:00:00Z", valid_from: "2026-12-03T05:00:00Z", valid_until: null, run_length_hours: 48, model_name: "ICON-D2" },
    ]);
    // Data that ends inside the ICON-D2-RUC hours comes from ICON-D2-RUC alone.
    expect(withRapidUpdateCycle(segments, CYCLE, info, Date.UTC(2026, 11, 2, 20), SEEN.now)).toEqual([
      { run_init_time: "2026-12-01T22:00:00Z", valid_from: null, valid_until: null, run_length_hours: 27, model_name: "ICON-D2-RUC" },
    ]);
  });
});

// The recorded answers. Without the file, or while one of its answers failed (429), these tests are skipped; then
// `node packages/download/test/fixtures/record-icon-native.mjs --set ruc` (or `--fill --set ruc`) records them.
const FIXTURE = new URL("./fixtures/icon-d2-ruc-2026-12-02.json", import.meta.url);
const recording = existsSync(FIXTURE)
  ? (JSON.parse(readFileSync(FIXTURE, "utf8")) as { now: number; exchanges: Exchange[]; probes?: Exchange[] })
  : null;
const complete = !!recording && [...recording.exchanges, ...(recording.probes ?? [])].every((e) => e.status === 200);

/** The recorded answer of every URL; any other request fails the test. */
function replay(exchanges: Exchange[]): FetchLike {
  return async (input) => {
    const exchange = exchanges.find((e) => e.url === String(input));
    if (!exchange) throw new Error(`not recorded: ${String(input)}`);
    const body = typeof exchange.body === "string" ? exchange.body : JSON.stringify(exchange.body);
    return new Response(body, { status: exchange.status, headers: { "Content-Type": "application/json" } });
  };
}

describe.skipIf(!complete)("ICON-D2 with ICON-D2-RUC: recorded answers (REQ-930)", () => {
  const { now, exchanges, probes = [] } = recording ?? { now: 0, exchanges: [] };
  const meta = (path: string) => exchanges.find((e) => e.url === metaUrl(path))?.body as OpenMeteoMeta;

  it("München: the run segments name the run of the values, ICON-D2-RUC first, then ICON-D2", async () => {
    const result = await download(replay(exchanges), now);
    const ruc = runInfoFromMeta(meta("dwd_icon_d2_ruc_native"));
    const native = runInfoFromMeta(meta("dwd_icon_d2_native"));
    const segments = result.availability["ICON-D2"]!.run_segments!;
    expect(segments.map((s) => [s.model_name, s.run_init_time])).toEqual([
      ["ICON-D2-RUC", ruc.init],
      ["ICON-D2", native.init],
    ]);
    // ICON-D2-RUC runs every hour, 27 hours long; ICON-D2 every 3 hours, 48 hours long.
    expect(ruc).toMatchObject({ intervalSeconds: 3600, resolutionSeconds: 3600 });
    expect(segments[0]).toMatchObject({ valid_from: null, run_length_hours: 27 });
    expect(segments[0]!.valid_until).toBe(canonicalTimestamp(ruc.dataEndEpoch! * 1000));
    expect(segments[1]).toMatchObject({ valid_from: segments[0]!.valid_until, valid_until: null, run_length_hours: 48 });
    expect(result.warnings.filter((w) => w.includes("run metadata"))).toEqual([]);
  });

  it("the probe: icon_d2 has the ICON-D2-RUC values exactly up to the end of the RUC segment, ICON-D2 values after", async () => {
    const result = await download(replay(exchanges), now);
    const [rucSegment] = result.availability["ICON-D2"]!.run_segments!;
    const switchAt = normalizeTimestamp(rucSegment!.valid_until!);
    const hourly = (probes[0]!.body as { hourly: Record<string, (number | null)[]> }).hourly;
    const times = (hourly.time as unknown as string[]).map((t) => normalizeTimestamp(t));
    const icon = hourly.temperature_2m_icon_d2!;
    const rucValues = hourly.temperature_2m_dwd_icon_d2_ruc_native!;
    const nativeValues = hourly.temperature_2m_dwd_icon_d2_native!;
    let fromRuc = 0;
    let fromNative = 0;
    times.forEach((t, i) => {
      if (icon[i] === null) return;
      if (t < switchAt) {
        expect(icon[i], new Date(t).toISOString()).toBe(rucValues[i]);
        fromRuc += 1;
      } else {
        expect(rucValues[i], new Date(t).toISOString()).toBeNull();
        expect(icon[i], new Date(t).toISOString()).toBe(nativeValues[i]);
        fromNative += 1;
      }
    });
    expect(fromRuc).toBeGreaterThan(20);
    expect(fromNative).toBeGreaterThan(10);
    // Some hours differ between both parts: the probe really tells them apart.
    expect(times.some((_t, i) => icon[i] !== null && rucValues[i] !== null && rucValues[i] !== nativeValues[i])).toBe(true);
  });
});
