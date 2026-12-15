// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * REQ-921: with the avalanche report button on, the page finds the place's EAWS micro-region in the boundaries it
 * ships and the bulletin of today or tomorrow in the EAWS collection; the lookup starts only after the weather's first
 * request to Open-Meteo and shows no error card. Bulletins: trimmed copies of the EAWS files of 1 and 2 December 2026
 * (`fixtures/avalanche-bulletins/`, regions, validity and provider only).
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  REGION_TOLERANCE_M,
  SERVICES,
  decodeRing as decodeScriptRing,
  encodeRing,
  ringDeviation,
  simplifyRing,
  type Ring,
} from "../scripts/avalanche-regions.mjs";
import {
  BULLETIN_BASE_URL,
  bulletinDay,
  bulletinUrl,
  findBulletin,
  findLastBulletin,
  findReport,
  findReportAround,
  localDay,
  parseBulletinTime,
  previousDay,
  seasonStart,
  type BulletinFetcher,
} from "../src/avalanche/bulletins.ts";
import { reportLink } from "../src/avalanche/links.ts";
import {
  BORDER_DISTANCE_M,
  NEAREST_REGION_M,
  SERVICE_URLS,
  createRegionLookup,
  decodeRing,
  type RegionLookup,
} from "../src/avalanche/regions.ts";
import {
  AvalancheReportProvider,
  REPORT_TTL_MS,
  lookUpReport,
  useAvalancheReport,
  type AvalancheLookup,
  type AvalancheReportState,
} from "../src/avalanche/report.ts";
import { NoticesProvider } from "../src/components/ErrorCards.tsx";
import { ConfigProvider, DEFAULT_CONFIG, type Place } from "../src/config/index.ts";
import { I18nProvider } from "../src/i18n/index.ts";
import { REGIONS_URL, resetModelData } from "../src/services/modelData.ts";
import {
  ChainProvider,
  ForecastProvider,
  LocationProvider,
  createForecastLoader,
  resetDisplaySettings,
  setAvalancheButton,
  useLocation,
} from "../src/state/index.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REGIONS_DIR = resolve(HERE, "../src/avalanche/regions");
const BULLETINS_DIR = resolve(HERE, "fixtures/avalanche-bulletins");
const MODEL_REGIONS = readFileSync(resolve(HERE, "../../../model-data/regions.geojson"), "utf8");

/** Places of the six countries (coordinates as the place search gives them). */
const PLACES = {
  Sölden: { lat: 46.966, lon: 11.007, region: "AT-07-20", service: "AT-07" },
  Malbun: { lat: 47.1017, lon: 9.6097, region: "CH-3311", service: "CH" },
  Garmisch: { lat: 47.4917, lon: 11.0955, region: "DE-BY-30", service: "DE-BY" },
  Oberstdorf: { lat: 47.4099, lon: 10.2797, region: "DE-BY-12", service: "DE-BY" },
  Chamonix: { lat: 45.9237, lon: 6.8694, region: "FR-03", service: "FR" },
  Zermatt: { lat: 46.0207, lon: 7.7491, region: "CH-4222", service: "CH" },
  Bormio: { lat: 46.4669, lon: 10.3707, region: "IT-25-SO-03", service: "IT-25" },
  Livigno: { lat: 46.5385, lon: 10.1356, region: "IT-25-SO-LI", service: "IT-25-SO-LI" },
  Bozen: { lat: 46.4983, lon: 11.3548, region: "IT-32-BZ-08-03", service: "IT-32-BZ" },
  "Gran Sasso": { lat: 42.4426, lon: 13.5582, region: "IT-MeteoMont-11-2", service: "IT-MeteoMont" },
  // REQ-948: Slovenia, before Meteomont in the order (its outline of convex hulls reaches over the border).
  "Kranjska Gora": { lat: 46.4845, lon: 13.7856, region: "SI-7", service: "SI" },
} as const;

/** Reads the shipped boundaries from disk, by file name, and counts what was read. */
function diskLookup(): { lookup: RegionLookup; read: string[] } {
  const read: string[] = [];
  const lookup = createRegionLookup({
    indexUrl: "avalanche-regions-index.json",
    serviceUrl: (service) => `avalanche-regions-${service}.json`,
    load: async (url) => {
      read.push(url);
      return JSON.parse(readFileSync(resolve(REGIONS_DIR, url), "utf8")) as unknown;
    },
  });
  return { lookup, read };
}

/** The fixtures as the EAWS serves them: 404 for a file not there (DE-BY: the season has not begun). */
function fixtureFetcher(days?: readonly string[]): { fetch: BulletinFetcher; urls: string[] } {
  const urls: string[] = [];
  const fetch: BulletinFetcher = async (url) => {
    urls.push(url);
    const name = url.slice(BULLETIN_BASE_URL.length).split("/").at(-1)!;
    const path = resolve(BULLETINS_DIR, name);
    if ((days && !days.some((day) => name.startsWith(day))) || !existsSync(path)) return null;
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  };
  return { fetch, urls };
}

const fixture = (name: string) => JSON.parse(readFileSync(resolve(BULLETINS_DIR, name), "utf8")) as unknown;

describe("micro-region of a place (REQ-921)", () => {
  for (const [name, place] of Object.entries(PLACES)) {
    it(`${name} lies in ${place.region}, only the file of ${place.service} is read`, async () => {
      const { lookup, read } = diskLookup();
      expect(await lookup.find(place.lat, place.lon)).toEqual({ service: place.service, id: place.region });
      expect(lookup.loaded()).toEqual([place.service]);
      expect(read).toEqual(["avalanche-regions-index.json", `avalanche-regions-${place.service}.json`]);
    });
  }

  it("München and the Feldberg lie in no region, and no service file is read", async () => {
    const { lookup } = diskLookup();
    expect(await lookup.find(48.1374, 11.5755)).toBeNull();
    expect(await lookup.find(47.8742, 8.0042)).toBeNull();
    expect(lookup.loaded()).toEqual([]);
  });

  it("a place in the thin gap between two simplified regions takes the nearest one", async () => {
    const { lookup } = diskLookup();
    // On the boundary of Zermatt's region, nudged outside every simplified polygon of CH but within NEAREST_REGION_M.
    const file = JSON.parse(readFileSync(resolve(REGIONS_DIR, "avalanche-regions-CH.json"), "utf8")) as {
      regions: { id: string; polygons: string[][] }[];
    };
    const ring = decodeRing(file.regions.find((region) => region.id === "CH-4222")!.polygons[0]![0]!);
    const found = await lookup.find(ring[1]! + 0.0005, ring[0]!);
    expect(found?.service).toBe("CH");
    expect(NEAREST_REGION_M).toBeLessThanOrEqual(300);
  });

  it("ships a file for every service, the index first, together at most 600 KB, deviation under 200 m", () => {
    const files = readdirSync(REGIONS_DIR);
    expect(files.sort()).toEqual(
      ["avalanche-regions-index.json", ...SERVICES.map((service) => `avalanche-regions-${service}.json`)].sort(),
    );
    expect(Object.keys(SERVICE_URLS).sort()).toEqual([...SERVICES].sort());
    const total = files.reduce((sum, file) => sum + statSync(resolve(REGIONS_DIR, file)).size, 0);
    expect(total).toBeLessThanOrEqual(600 * 1024);
    const index = JSON.parse(readFileSync(resolve(REGIONS_DIR, "avalanche-regions-index.json"), "utf8")) as {
      license: string;
      maxDeviationM: number;
      services: { service: string }[];
    };
    expect(index.license).toBe("CC0-1.0");
    expect(index.maxDeviationM).toBeLessThan(200);
    // Regional services before Meteomont, Livigno before the rest of Lombardy.
    const order = index.services.map((entry) => entry.service);
    expect(order).toEqual([...SERVICES]);
    expect(order.at(-1)).toBe("IT-MeteoMont");
    expect(order.indexOf("IT-25-SO-LI")).toBeLessThan(order.indexOf("IT-25"));
    expect(order.indexOf("SI")).toBeLessThan(order.indexOf("IT-MeteoMont"));
  });

  it("simplifies a ring within the tolerance and decodes what it encodes (scripts/avalanche-regions.mjs)", () => {
    // A jagged ring of some 5 km, points every 20 m with steps up to 80 m.
    const ring: Ring = [];
    for (let i = 0; i < 400; i += 1) {
      const angle = (i / 400) * 2 * Math.PI;
      const wobble = ((i * 7919) % 13) / 13;
      const r = 0.02 + 0.0007 * wobble;
      ring.push([11 + r * Math.cos(angle) * 1.47, 47 + r * Math.sin(angle)]);
    }
    const simple = simplifyRing(ring, REGION_TOLERANCE_M.default);
    expect(simple.length).toBeLessThan(ring.length / 3);
    const decoded = decodeScriptRing(encodeRing(simple));
    expect(ringDeviation(ring, decoded)).toBeLessThan(REGION_TOLERANCE_M.default + 15);
    // The page decodes like the script.
    expect(Array.from(decodeRing(encodeRing(simple)))).toEqual(decoded.flat());
    expect(Math.max(...Object.values(REGION_TOLERANCE_M))).toBeLessThan(200);
  });
});

describe("bulletin of today or tomorrow (REQ-921)", () => {
  // 1 December 2026: 11:00 and 18:00 in the Alps (CET).
  const MORNING = Date.UTC(2026, 11, 1, 10);
  const EVENING = Date.UTC(2026, 11, 1, 17);
  const soelden = { service: "AT-07", id: "AT-07-20" };

  it("reads the day of a part from the end of its validity, in the Alps' time", () => {
    expect(bulletinDay("2026-12-02T16:00:00+00:00")).toBe("2026-12-02"); // Euregio, 17:00
    expect(bulletinDay("2026-12-02T23:00:00+00:00")).toBe("2026-12-02"); // AINEVA, midnight
    expect(bulletinDay("2026-12-02T00:00:00+01:00")).toBe("2026-12-01"); // Meteomont, midnight
    expect(bulletinDay("2026-12-02T23:59:59")).toBe("2026-12-02"); // Livigno, no offset
    expect(bulletinDay("2026-12-01T18:00:00+01:00")).toBe("2026-12-01"); // Météo-France
    expect(parseBulletinTime("2026-12-02T00:00:00")).toBe(Date.UTC(2026, 11, 1, 23));
    expect(parseBulletinTime("2026-07-02T00:00:00")).toBe(Date.UTC(2026, 6, 1, 22));
    expect(localDay(Date.UTC(2026, 11, 1, 23, 30))).toBe("2026-12-02");
    expect(bulletinUrl("2026-12-02", "IT-MeteoMont")).toBe(
      "https://static.avalanche.report/eaws_bulletins/2026-12-02/2026-12-02-IT-MeteoMont.json",
    );
  });

  it("before tomorrow's bulletin is out: today's", async () => {
    const { fetch, urls } = fixtureFetcher(["2026-12-01"]);
    const report = await findReport(soelden, MORNING, fetch);
    expect(report).toMatchObject({ region: soelden, tomorrow: false, bulletin: { day: "2026-12-01" } });
    expect(report?.bulletin.id).toMatch(/^f4448a4f/);
    expect(report?.bulletin.provider?.website).toBe("https://avalanche.report");
    expect(urls).toEqual([bulletinUrl("2026-12-02", "AT-07"), bulletinUrl("2026-12-01", "AT-07")]);
  });

  it("once tomorrow's is out: tomorrow's, from its file alone", async () => {
    const { fetch, urls } = fixtureFetcher();
    const report = await findReport(soelden, EVENING, fetch);
    expect(report).toMatchObject({ tomorrow: true, bulletin: { day: "2026-12-02" } });
    expect(report?.bulletin.id).toMatch(/^0131d31b/);
    expect(report?.bulletin.regionIds).toContain("AT-07-20");
    expect(urls).toEqual([bulletinUrl("2026-12-02", "AT-07")]);
  });

  it("an old bulletin in tomorrow's file does not count as tomorrow's (Météo-France)", async () => {
    const { fetch } = fixtureFetcher();
    const report = await findReport({ service: "FR", id: "FR-03" }, EVENING, fetch);
    expect(report).toMatchObject({ tomorrow: false, bulletin: { day: "2026-12-01", validUntil: "2026-12-01T18:00:00+01:00" } });
  });

  it("files with both days (Meteomont) and times without offset (Livigno)", async () => {
    const { fetch } = fixtureFetcher();
    const meteomont = await findReport({ service: "IT-MeteoMont", id: "IT-MeteoMont-11-2" }, EVENING, fetch);
    expect(meteomont).toMatchObject({ tomorrow: true, bulletin: { day: "2026-12-02" } });
    const morning = await findReport({ service: "IT-MeteoMont", id: "IT-MeteoMont-11-2" }, MORNING, fixtureFetcher(["2026-12-01"]).fetch);
    expect(morning).toMatchObject({ tomorrow: false, bulletin: { day: "2026-12-01" } });
    const livigno = await findReport({ service: "IT-25-SO-LI", id: "IT-25-SO-LI" }, EVENING, fetch);
    expect(livigno).toMatchObject({ tomorrow: true, bulletin: { day: "2026-12-02", regionIds: ["IT-25-SO-LI"] } });
  });

  it("the warning region follows the day's grouping: another part with other regions the next day", async () => {
    const region = { service: "AT-07", id: "AT-07-25" };
    const today = await findReport(region, MORNING, fixtureFetcher(["2026-12-01"]).fetch);
    const tomorrow = await findReport(region, EVENING, fixtureFetcher().fetch);
    expect(today?.bulletin.regionIds.sort()).toEqual(["AT-07-25", "AT-07-26-02"]);
    expect(tomorrow?.bulletin.regionIds).toContain("AT-02-05-01");
    expect(tomorrow?.bulletin.id).not.toBe(today?.bulletin.id);
  });

  it("no bulletin on either day (LWD Bayern before the season): none", async () => {
    expect(await findReport({ service: "DE-BY", id: "DE-BY-30" }, EVENING, fixtureFetcher().fetch)).toBeNull();
    expect(findBulletin(fixture("2026-12-01-CH.json"), "CH-9999", "2026-12-01")).toBeNull();
    expect(findBulletin({ nothing: true }, "CH-3311", "2026-12-01")).toBeNull();
  });
});

describe("the last bulletin without one for today or tomorrow (REQ-944)", () => {
  /** 2 December 2026, 12:00 in the Alps: Météo-France's file of the day holds only FR-03's bulletin until 1 December. */
  const NOON = Date.UTC(2026, 11, 2, 11);
  const chamonix = { service: "FR", id: "FR-03" };

  /** A day file with one part for `regionId`, valid from 17:00 the day before to 17:00 of `day`. */
  function dayFile(day: string, regionId: string, id = `${regionId}_${day}`) {
    const [year, month, date] = day.split("-").map(Number) as [number, number, number];
    const before = new Date(Date.UTC(year, month - 1, date - 1)).toISOString().slice(0, 10);
    return {
      bulletins: [
        {
          bulletinID: id,
          publicationTime: `${before}T16:00:00Z`,
          validTime: { startTime: `${before}T16:00:00Z`, endTime: `${day}T16:00:00Z` },
          regions: [{ regionID: regionId }],
          source: { provider: { name: "Test", website: "https://example.org" } },
        },
      ],
    };
  }

  /** Serves `files` (by file name), 404 for the rest, and logs every request. */
  function memoryFetcher(files: Record<string, unknown>): { fetch: BulletinFetcher; urls: string[] } {
    const urls: string[] = [];
    const fetch: BulletinFetcher = async (url) => {
      urls.push(url);
      return files[url.split("/").at(-1)!] ?? null;
    };
    return { fetch, urls };
  }

  it("FR-03 on 2 December: the bulletin of 30 November to 1 December in the file of the day, as the last", async () => {
    const { fetch, urls } = fixtureFetcher(["2026-12-01", "2026-12-02"]);
    const report = await findReport(chamonix, NOON, fetch);
    expect(report).toMatchObject({
      region: chamonix,
      tomorrow: false,
      last: true,
      bulletin: { day: "2026-12-01", validFrom: "2026-11-30T16:00:00+01:00", validUntil: "2026-12-01T18:00:00+01:00" },
    });
    expect(report?.bulletin.id).toBe("FR-03_2026-11-30T16:00:00+01:00");
    // Tomorrow's file (none yet) and today's; no file of the days before.
    expect(urls).toEqual([bulletinUrl("2026-12-03", "FR"), bulletinUrl("2026-12-02", "FR")]);
    // A region of the same file with a bulletin for today stays "today".
    expect(await findReport({ service: "FR", id: "FR-13" }, NOON, fetch)).toMatchObject({ tomorrow: false, bulletin: { day: "2026-12-02" } });
    expect((await findReport({ service: "FR", id: "FR-13" }, NOON, fetch))?.last).toBeUndefined();
  });

  it("the micro-region only in the file of three days before: that bulletin, one request at a time, backwards", async () => {
    const region = { service: "AT-07", id: "AT-07-20" };
    const { fetch, urls } = memoryFetcher({
      "2026-11-29-AT-07.json": dayFile("2026-11-29", "AT-07-20", "three days before"),
      "2026-11-28-AT-07.json": dayFile("2026-11-28", "AT-07-20", "four days before"),
      // Days before 2 December without the micro-region.
      "2026-12-01-AT-07.json": dayFile("2026-12-01", "AT-07-99"),
    });
    let running = 0;
    let most = 0;
    const counted: BulletinFetcher = async (url, signal) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((done) => setTimeout(done, 1));
      running -= 1;
      return fetch(url, signal);
    };
    const report = await findReport(region, NOON, counted);
    expect(report).toMatchObject({ last: true, tomorrow: false, bulletin: { id: "three days before", day: "2026-11-29" } });
    expect(urls).toEqual([
      bulletinUrl("2026-12-03", "AT-07"),
      bulletinUrl("2026-12-02", "AT-07"),
      bulletinUrl("2026-12-01", "AT-07"),
      bulletinUrl("2026-11-30", "AT-07"),
      bulletinUrl("2026-11-29", "AT-07"),
    ]);
    expect(most).toBe(1);
    // The Euregio's address carries the day of that bulletin.
    expect(reportLink(report!, "de")?.href).toBe("https://lawinen.report/bulletin/2026-11-29?region=AT-07-20");
  });

  it("no file since 1 October: no report, and no request for a day before 1 October", async () => {
    const { fetch, urls } = memoryFetcher({ "2026-09-30-DE-BY.json": dayFile("2026-09-30", "DE-BY-30") });
    expect(await findReport({ service: "DE-BY", id: "DE-BY-30" }, NOON, fetch)).toBeNull();
    const days = urls.map((url) => url.split("/").at(-2)!);
    expect(days[0]).toBe("2026-12-03");
    expect(days.at(-1)).toBe("2026-10-01");
    expect([...days].sort()[0]).toBe("2026-10-01");
    // Every day from tomorrow back to 1 October, each once.
    expect(new Set(days).size).toBe(days.length);
    expect(days).toHaveLength(64);
  });

  it("the season starts on 1 October: in spring the one before, on 1 October nothing before it", async () => {
    expect(seasonStart("2026-12-02")).toBe("2026-10-01");
    expect(seasonStart("2027-03-15")).toBe("2026-10-01");
    expect(seasonStart("2026-10-01")).toBe("2026-10-01");
    expect(previousDay("2026-03-01")).toBe("2026-02-28");
    const { fetch, urls } = memoryFetcher({});
    expect(await findReport({ service: "DE-BY", id: "DE-BY-30" }, Date.UTC(2026, 9, 1, 10), fetch)).toBeNull();
    expect(urls).toEqual([bulletinUrl("2026-10-02", "DE-BY"), bulletinUrl("2026-10-01", "DE-BY")]);
  });

  it("the latest expired part of a file; a failing request fails the lookup", async () => {
    const file = { bulletins: [...dayFile("2026-11-29", "X-1").bulletins, ...dayFile("2026-11-30", "X-1", "later").bulletins] };
    expect(findLastBulletin(file, "X-1", "2026-12-02")?.id).toBe("later");
    expect(findLastBulletin(file, "X-1", "2026-11-30")?.id).toBe("X-1_2026-11-29");
    expect(findLastBulletin(file, "X-2", "2026-12-02")).toBeNull();
    const failing: BulletinFetcher = async (url) => {
      if (url.includes("2026-11-30")) throw new Error("offline");
      return null;
    };
    await expect(findReport({ service: "DE-BY", id: "DE-BY-30" }, NOON, failing)).rejects.toThrow("offline");
  });
});

describe("a place near the border of another micro-region (REQ-947)", () => {
  /** 1 December 2026, 18:00 in the Alps: tomorrow's bulletins are out. */
  const EVENING = Date.UTC(2026, 11, 1, 17);
  const BORDER_DIR = resolve(HERE, "fixtures/avalanche-border");

  /**
   * Boundaries drawn for the test: two regions of Aosta side by side (IT-23-AO-13 west, IT-23-AO-12 east of 11° E) and
   * one of Piemonte north of both (IT-21-TO-05, north of 47.05° N); Piemonte first in the index, as in the real one.
   */
  const square = (west: number, south: number, east: number, north: number) => [
    [encodeRing([[west, south], [east, south], [east, north], [west, north], [west, south]])],
  ];
  const DRAWN: Record<string, unknown> = {
    index: {
      outlineMarginM: 1_500,
      maxDeviationM: 0,
      services: [
        { service: "IT-21", bounds: [10.9, 47.05, 11.1, 47.15], outline: square(10.9, 47.05, 11.1, 47.15) },
        { service: "IT-23", bounds: [10.9, 46.95, 11.1, 47.05], outline: square(10.9, 46.95, 11.1, 47.05) },
      ],
    },
    "IT-21": { service: "IT-21", regions: [{ id: "IT-21-TO-05", polygons: square(10.9, 47.05, 11.1, 47.15) }] },
    "IT-23": {
      service: "IT-23",
      regions: [
        { id: "IT-23-AO-13", polygons: square(10.9, 46.95, 11.0, 47.05) },
        { id: "IT-23-AO-12", polygons: square(11.0, 46.95, 11.1, 47.05) },
      ],
    },
  };
  function drawnLookup(): RegionLookup {
    return createRegionLookup({ indexUrl: "index", serviceUrl: (service) => service, load: async (url) => DRAWN[url] });
  }
  /** A point `west` metres west of 11° E and `south` metres south of 47.05° N. */
  const point = (west: number, south: number) => ({
    lat: 47.05 - south / 111_320,
    lon: 11 - west / (111_320 * Math.cos(((47.05 - south / 111_320) * Math.PI) / 180)),
  });
  /** In IT-23-AO-13: 300 m and 700 m from IT-23-AO-12, 300 m from IT-21-TO-05, far from both. */
  const NEAR = point(300, 5_000);
  const FAR = point(700, 5_000);
  const NORTH = point(4_000, 300);
  const MIDDLE = point(4_000, 5_000);

  /** A part of an AINEVA file for `day` (valid to midnight) with `regions` and danger ratings `levels`. */
  function part(regions: string[], levels: string[], day = "2026-12-02") {
    return {
      bulletinID: `${regions.join("+")} ${day}`,
      validTime: { startTime: `${previousDay(day)}T23:00:00+00:00`, endTime: `${day}T23:00:00+00:00` },
      regions: regions.map((regionID) => ({ regionID })),
      dangerRatings: levels.map((mainValue, index) => ({ mainValue, validTimePeriod: index % 2 ? "later" : "earlier" })),
      source: { provider: { name: "AINEVA", website: "https://bollettini-en.aineva.it" } },
    };
  }
  /** Serves `files` (by file name), 404 for the rest, and logs every request. */
  function served(files: Record<string, unknown[]>): { fetch: BulletinFetcher; urls: string[] } {
    const urls: string[] = [];
    const fetch: BulletinFetcher = async (url) => {
      urls.push(url.split("/").at(-1)!);
      const bulletins = files[url.split("/").at(-1)!];
      return bulletins ? { bulletins } : null;
    };
    return { fetch, urls };
  }
  async function lookUp(at: { lat: number; lon: number }, files: Record<string, unknown[]>, regions = drawnLookup()) {
    const bulletins = served(files);
    const state = await lookUpReport({ regions, fetchBulletin: bulletins.fetch, now: () => EVENING }, at.lat, at.lon);
    return { state, urls: bulletins.urls, regions };
  }

  it("finds the regions within 500 m of the place, its own first; a place far from every border only its own", async () => {
    expect(BORDER_DISTANCE_M).toBe(500);
    const regions = drawnLookup();
    expect(await regions.around(NEAR.lat, NEAR.lon)).toEqual([
      { service: "IT-23", id: "IT-23-AO-13" },
      { service: "IT-23", id: "IT-23-AO-12" },
    ]);
    expect(await regions.around(FAR.lat, FAR.lon)).toEqual([{ service: "IT-23", id: "IT-23-AO-13" }]);
    const far = drawnLookup();
    expect(await far.around(MIDDLE.lat, MIDDLE.lon)).toEqual([{ service: "IT-23", id: "IT-23-AO-13" }]);
    expect(far.loaded()).toEqual(["IT-23"]);
    expect(await regions.around(48, 11)).toEqual([]);
  });

  it("300 m from the border, the neighbour higher: the neighbour's bulletin and link, from the one file of the service", async () => {
    const { state, urls } = await lookUp(NEAR, {
      "2026-12-02-IT-23.json": [part(["IT-23-AO-13"], ["moderate"]), part(["IT-23-AO-12"], ["low", "considerable"])],
    });
    expect(state).toMatchObject({
      status: "ready",
      report: { region: { service: "IT-23", id: "IT-23-AO-12" }, tomorrow: true, bulletin: { day: "2026-12-02", dangerLevel: 3 } },
    });
    if (state.status !== "ready") throw new Error(state.status);
    expect(reportLink(state.report, "de")).toEqual({
      href: "https://bollettini-de.aineva.it/bulletin/2026-12-02?region=IT-23-AO-12",
      provider: "AINEVA Valle d'Aosta",
    });
    expect(urls).toEqual(["2026-12-02-IT-23.json"]);
  });

  it("equally high: the place's own region", async () => {
    const { state } = await lookUp(NEAR, {
      "2026-12-02-IT-23.json": [part(["IT-23-AO-13"], ["considerable"]), part(["IT-23-AO-12"], ["moderate", "considerable"])],
    });
    expect(state).toMatchObject({ status: "ready", report: { region: { id: "IT-23-AO-13" }, bulletin: { dangerLevel: 3 } } });
  });

  it("700 m from the border: the place's own region, even with the neighbour higher", async () => {
    const { state } = await lookUp(FAR, {
      "2026-12-02-IT-23.json": [part(["IT-23-AO-13"], ["low"]), part(["IT-23-AO-12"], ["very_high"])],
    });
    expect(state).toMatchObject({ status: "ready", report: { region: { id: "IT-23-AO-13" }, bulletin: { dangerLevel: 1 } } });
  });

  it("the neighbour without a bulletin: the place's own region", async () => {
    const { state } = await lookUp(NEAR, { "2026-12-02-IT-23.json": [part(["IT-23-AO-13"], ["moderate"])] });
    expect(state).toMatchObject({ status: "ready", report: { region: { id: "IT-23-AO-13" }, tomorrow: true } });
  });

  it("the neighbour in another service: both services' boundaries and bulletins are read, the higher counts", async () => {
    const { state, urls, regions } = await lookUp(NORTH, {
      "2026-12-02-IT-23.json": [part(["IT-23-AO-13", "IT-23-AO-12"], ["considerable"])],
      "2026-12-02-IT-21.json": [part(["IT-21-TO-05"], ["moderate", "high"])],
    });
    expect(state).toMatchObject({ status: "ready", report: { region: { service: "IT-21", id: "IT-21-TO-05" }, bulletin: { dangerLevel: 4 } } });
    expect(regions.loaded().sort()).toEqual(["IT-21", "IT-23"]);
    expect(urls).toEqual(["2026-12-02-IT-23.json", "2026-12-02-IT-21.json"]);
    if (state.status === "ready") expect(reportLink(state.report, "en")?.provider).toBe("AINEVA Piemonte");
  });

  it("only the neighbour with a current bulletin: the neighbour, whatever its level", async () => {
    const { state } = await lookUp(NORTH, { "2026-12-02-IT-21.json": [part(["IT-21-TO-05"], ["low"])] });
    expect(state).toMatchObject({ status: "ready", report: { region: { id: "IT-21-TO-05" }, tomorrow: true } });
  });

  it("neither with a current bulletin: the last bulletin of the place's own region (REQ-944)", async () => {
    const { state, urls } = await lookUp(NORTH, {
      "2026-11-29-IT-23.json": [part(["IT-23-AO-13"], ["high"], "2026-11-29")],
      "2026-11-29-IT-21.json": [part(["IT-21-TO-05"], ["very_high"], "2026-11-29")],
    });
    expect(state).toMatchObject({ status: "ready", report: { region: { id: "IT-23-AO-13" }, last: true, bulletin: { day: "2026-11-29" } } });
    // Tomorrow's and today's file of each service once, then the days before for the place's own region only.
    expect(urls).toEqual([
      "2026-12-02-IT-23.json",
      "2026-12-01-IT-23.json",
      "2026-12-02-IT-21.json",
      "2026-12-01-IT-21.json",
      "2026-11-30-IT-23.json",
      "2026-11-29-IT-23.json",
    ]);
  });

  it("the danger level: the highest over elevations, times of day and parts; none without a rated level", () => {
    const file = {
      bulletins: [part(["X-1"], ["low", "moderate"]), part(["X-1", "X-2"], ["no_snow", "considerable"]), part(["X-3"], ["no_rating"])],
    };
    expect(findBulletin(file, "X-1", "2026-12-02")).toMatchObject({ id: "X-1 2026-12-02", dangerLevel: 3 });
    expect(findBulletin(file, "X-2", "2026-12-02")?.dangerLevel).toBe(3);
    expect(findBulletin(file, "X-3", "2026-12-02")).not.toHaveProperty("dangerLevel");
  });

  it("a single region asks exactly what findReport asks", async () => {
    const files = { "2026-12-01-IT-23.json": [part(["IT-23-AO-13"], ["low"], "2026-12-01")] };
    const alone = served(files);
    const around = served(files);
    const region = { service: "IT-23", id: "IT-23-AO-13" };
    expect(await findReportAround([region], EVENING, around.fetch)).toEqual(await findReport(region, EVENING, alone.fetch));
    expect(around.urls).toEqual(alone.urls);
  });

  it("Gran Paradiso between Aosta and Piemonte, with the boundaries shipped: Piemonte's higher level counts", async () => {
    const { lookup } = diskLookup();
    const gran = { lat: 45.517, lon: 7.267 };
    const regions = await lookup.around(gran.lat, gran.lon);
    expect(regions[0]).toEqual({ service: "IT-23", id: "IT-23-AO-13" });
    expect(regions).toContainEqual({ service: "IT-21", id: "IT-21-TO-05" });
    // No Meteomont region: there Aosta and Piemonte go first.
    expect(regions.some((region) => region.service === "IT-MeteoMont")).toBe(false);
    const fetch: BulletinFetcher = async (url) => {
      const path = resolve(BORDER_DIR, url.split("/").at(-1)!);
      return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as unknown) : null;
    };
    const state = await lookUpReport({ regions: lookup, fetchBulletin: fetch, now: () => EVENING }, gran.lat, gran.lon);
    expect(state).toMatchObject({ status: "ready", report: { region: { id: "IT-21-TO-05" }, tomorrow: true, bulletin: { dangerLevel: 4 } } });
    if (state.status === "ready") {
      expect(reportLink(state.report, "de")?.href).toBe("https://bollettini-de.aineva.it/bulletin/2026-12-02?region=IT-21-TO-05");
    }
  });

  it("across the border of Slovenia, with the boundaries shipped: both services read, the higher level counts (REQ-948)", async () => {
    // Predil pass on the border of Friuli (IT-36) and Slovenia (SI-6).
    const predil = { lat: 46.4189, lon: 13.5786 };
    const { lookup } = diskLookup();
    const regions = await lookup.around(predil.lat, predil.lon);
    // Meteomont (all of Italy, last in the order) may fill the thin gaps between the simplified borders of the two.
    expect(regions.map((region) => region.service)).toEqual(expect.arrayContaining(["IT-36", "SI"]));
    expect(regions).toContainEqual({ service: "SI", id: "SI-6" });
    const italian = regions.find((region) => region.service === "IT-36")!;
    for (const [higher, href] of [
      ["SI", "https://si.lawinen-warnung.eu/bulletin/2026-12-02?language=de&region=SI-6"],
      ["IT-36", `https://lawinen.report/bulletin/2026-12-02?region=${italian.id}`],
    ] as const) {
      const { state, urls } = await lookUp(
        predil,
        {
          "2026-12-02-SI.json": [part(["SI-6"], higher === "SI" ? ["high"] : ["moderate"])],
          "2026-12-02-IT-36.json": [part([italian.id], higher === "IT-36" ? ["high"] : ["moderate"])],
        },
        lookup,
      );
      expect(state, higher).toMatchObject({ status: "ready", report: { region: { service: higher }, bulletin: { dangerLevel: 4 } } });
      expect(urls).toEqual(expect.arrayContaining(["2026-12-02-IT-36.json", "2026-12-02-SI.json"]));
      if (state.status === "ready") expect(reportLink(state.report, "de")?.href).toBe(href);
    }
    // Loibl pass on the border of Carinthia (AT-02) and Slovenia: the neighbour in Austria takes part as well.
    const loibl = await diskLookup().lookup.around(46.4386, 14.2556);
    expect(loibl.map((region) => region.service)).toEqual(expect.arrayContaining(["AT-02", "SI"]));
  });
});

describe("the lookup on the page (REQ-920, REQ-921)", () => {
  const log: string[] = [];
  let state: AvalancheReportState = { status: "off" };
  let select: ((place: Place) => void) | null = null;

  function Probe() {
    const report = useAvalancheReport();
    const { setLocation } = useLocation();
    useEffect(() => {
      state = report;
      select = setLocation;
    });
    return <output data-testid="report">{report.status}</output>;
  }

  /** A fake Open-Meteo that never answers (the forecast keeps loading) and logs each request. */
  const openMeteo = vi.fn((url: string, init?: RequestInit) => {
    log.push(`open-meteo ${new URL(url).searchParams.get("latitude")}`);
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
    });
  });

  function lookupLogged(days?: readonly string[]): AvalancheLookup {
    const regions = diskLookup().lookup;
    const bulletins = fixtureFetcher(days);
    return {
      regions: {
        loaded: regions.loaded,
        find: (lat, lon, signal) => {
          log.push(`avalanche ${lat}`);
          return regions.find(lat, lon, signal);
        },
        // The page looks up the region and its neighbours within 500 m (REQ-947).
        around: (lat, lon, signal) => {
          log.push(`avalanche ${lat}`);
          return regions.around(lat, lon, signal);
        },
      },
      fetchBulletin: (url, signal) => {
        log.push(`bulletin ${url.split("/").at(-1)}`);
        return bulletins.fetch(url, signal);
      },
      now: () => Date.now(),
    };
  }

  function renderPage(lookup: AvalancheLookup, initial: Place) {
    return render(
      <ConfigProvider config={DEFAULT_CONFIG}>
        <I18nProvider languages={["en"]} fallbackLanguage="en" browserLanguages={[]}>
          <NoticesProvider>
            <LocationProvider initial={initial}>
              <ChainProvider>
                <ForecastProvider loader={createForecastLoader({ fetch: openMeteo })}>
                  <AvalancheReportProvider lookup={lookup}>
                    <Probe />
                  </AvalancheReportProvider>
                </ForecastProvider>
              </ChainProvider>
            </LocationProvider>
          </NoticesProvider>
        </I18nProvider>
      </ConfigProvider>,
    );
  }

  /** Lets requests, renders and the lookup's timer run (each round flushes what the one before scheduled). */
  async function settle() {
    for (let round = 0; round < 4; round += 1) await act(async () => void (await vi.advanceTimersByTimeAsync(20)));
  }
  const soelden: Place = { name: "Sölden", lat: PLACES.Sölden.lat, lon: PLACES.Sölden.lon };
  const zermatt: Place = { name: "Zermatt", lat: PLACES.Zermatt.lat, lon: PLACES.Zermatt.lon };

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 1, 17), toFake: ["setTimeout", "clearTimeout", "Date"] });
    log.length = 0;
    openMeteo.mockClear();
    window.localStorage.clear();
    resetDisplaySettings();
    resetModelData();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => (url === REGIONS_URL ? new Response(MODEL_REGIONS) : new Response("", { status: 404 }))),
    );
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    window.localStorage.clear();
    resetDisplaySettings();
    resetModelData();
  });

  it("switched off: looks nothing up", async () => {
    renderPage(lookupLogged(), soelden);
    await settle();
    expect(screen.getByTestId("report").textContent).toBe("off");
    expect(log.some((entry) => entry.startsWith("open-meteo"))).toBe(true);
    expect(log.filter((entry) => !entry.startsWith("open-meteo"))).toEqual([]);
  });

  it("switched on: starts only after the weather's first request, also after a new place, and finds tomorrow's bulletin", async () => {
    act(() => setAvalancheButton(true));
    renderPage(lookupLogged(), soelden);
    await settle();
    const first = log.findIndex((entry) => entry.startsWith("open-meteo"));
    const lookup = log.indexOf(`avalanche ${PLACES.Sölden.lat}`);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(lookup).toBeGreaterThan(first);
    expect(state).toMatchObject({ status: "ready", report: { region: { id: "AT-07-20" }, tomorrow: true } });
    // The forecast still loads: the report does not wait for it to finish, only for its start.
    expect(log).toContain("bulletin 2026-12-02-AT-07.json");

    log.length = 0;
    act(() => select!(zermatt));
    expect(screen.getByTestId("report").textContent).toBe("loading");
    await settle();
    const weather = log.findIndex((entry) => entry === `open-meteo ${PLACES.Zermatt.lat}`);
    const again = log.indexOf(`avalanche ${PLACES.Zermatt.lat}`);
    expect(weather).toBeGreaterThanOrEqual(0);
    expect(again).toBeGreaterThan(weather);
    expect(state).toMatchObject({ status: "ready", report: { region: { service: "CH", id: "CH-4222" } } });

    // Back to the place before: it waits for its own request again.
    log.length = 0;
    act(() => select!(soelden));
    await settle();
    expect(log.findIndex((entry) => entry.startsWith("open-meteo"))).toBeLessThan(
      log.indexOf(`avalanche ${PLACES.Sölden.lat}`),
    );
  });

  it("looks again after REPORT_TTL_MS, so the button turns to tomorrow once the bulletin is out", async () => {
    vi.setSystemTime(Date.UTC(2026, 11, 1, 10));
    act(() => setAvalancheButton(true));
    // Tomorrow's file is not out in the morning; in the evening it is.
    let evening = false;
    const lookup = lookupLogged();
    const morningFetch = fixtureFetcher(["2026-12-01"]).fetch;
    const eveningFetch = fixtureFetcher().fetch;
    lookup.fetchBulletin = (url, signal) => (evening ? eveningFetch : morningFetch)(url, signal);
    renderPage(lookup, soelden);
    await settle();
    expect(state).toMatchObject({ status: "ready", report: { tomorrow: false } });
    evening = true;
    await act(async () => void (await vi.advanceTimersByTimeAsync(REPORT_TTL_MS)));
    await settle();
    expect(state).toMatchObject({ status: "ready", report: { tomorrow: true } });
  });

  it("no bulletin this season holds REPORT_TTL_MS too, then the first one counts as the last (REQ-944)", async () => {
    act(() => setAvalancheButton(true));
    const lookup = lookupLogged();
    let issued = false;
    const plain = lookup.fetchBulletin;
    // LWD Bayern issues its first bulletin (for 1 December) while the page stays open.
    lookup.fetchBulletin = async (url, signal) =>
      issued && url.endsWith("/2026-12-01-DE-BY.json")
        ? { bulletins: [{ validTime: { startTime: "2026-11-30T16:00:00Z", endTime: "2026-12-01T16:00:00Z" }, regions: [{ regionID: "DE-BY-30" }] }] }
        : plain(url, signal);
    vi.setSystemTime(Date.UTC(2026, 11, 2, 11));
    renderPage(lookup, { name: "Garmisch", lat: PLACES.Garmisch.lat, lon: PLACES.Garmisch.lon });
    await settle();
    expect(state).toMatchObject({ status: "none", region: { id: "DE-BY-30" } });
    issued = true;
    await act(async () => void (await vi.advanceTimersByTimeAsync(REPORT_TTL_MS - 1_000)));
    expect(state).toMatchObject({ status: "none" });
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
    await settle();
    expect(state).toMatchObject({ status: "ready", report: { last: true, bulletin: { day: "2026-12-01" } } });
  });

  it("a place outside, a region without bulletin and a failure: states without an error card", async () => {
    act(() => setAvalancheButton(true));
    const lookup = lookupLogged();
    renderPage(lookup, { name: "München", lat: 48.1374, lon: 11.5755 });
    await settle();
    expect(state).toEqual({ status: "outside" });

    act(() => select!({ name: "Garmisch", lat: PLACES.Garmisch.lat, lon: PLACES.Garmisch.lon }));
    await settle();
    expect(state).toMatchObject({ status: "none", region: { id: "DE-BY-30" } });

    lookup.fetchBulletin = () => Promise.reject(new Error("offline"));
    act(() => select!(soelden));
    await settle();
    expect(state).toMatchObject({ status: "error" });
    expect(screen.queryByTestId("error-card")).toBeNull();
  });
});
