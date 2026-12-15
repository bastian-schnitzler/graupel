// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * REQ-945: two test places per warning service (`fixtures/avalanche-places.json`, at least two per service of
 * SERVICES, in different micro-regions). For each the lookup with the shipped boundaries finds the expected micro-region
 * and service, and the link of links.ts is the address of that region's bulletin (REQ-942, REQ-943, REQ-946): region and, where
 * the service has it, day in the address; Météo-France the page of the massif's area, Livigno and Meteomont their page.
 * Without network: the bulletin is a synthetic one of a fixed day. Whether the links really reach the region on the
 * services' sites checks `scripts/check-avalanche-links.mjs` (not in CI). REQ-947: which test places lie within 500 m
 * of another micro-region, so that the button may open the neighbour's bulletin instead.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SERVICES } from "../scripts/avalanche-regions.mjs";
import type { AvalancheReport } from "../src/avalanche/bulletins.ts";
import { SERVICE_LINKS, reportLink } from "../src/avalanche/links.ts";
import { createRegionLookup } from "../src/avalanche/regions.ts";
import type { Language } from "../src/i18n/index.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REGIONS_DIR = resolve(HERE, "../src/avalanche/regions");

interface TestPlace {
  name: string;
  lat: number;
  lon: number;
  service: string;
  region: string;
  /** German name of the micro-region (eaws-regions), which the live check looks for on the service's page. */
  regionName: string;
}

const { places: PLACES } = JSON.parse(readFileSync(resolve(HERE, "fixtures/avalanche-places.json"), "utf8")) as {
  places: TestPlace[];
};

/** Services with a single micro-region: their two places share it. */
const SINGLE_REGION = new Set(["IT-25-SO-LI"]);

/** Day of the synthetic bulletin. */
const DAY = "2026-12-03";

const MF = "https://meteofrance.com/meteo-montagne";
/** Météo-France: the area page of each test place's massif (as the area pages load the massifs). */
const MASSIF_AREA: Readonly<Record<string, string>> = {
  "FR-03": "alpes-du-nord",
  "FR-13": "alpes-du-sud",
  "FR-66": "pyrenees",
};

/**
 * The test places' AINEVA micro-regions that lie wholly inside the Euregio's map (REQ-946): Macugnaga, Courmayeur,
 * Breuil-Cervinia, Bormio, Madesimo, Cortina, Asiago, Sella Nevea, Forni di Sopra. Sestriere and the Marche are outside.
 */
const ON_EUREGIO_MAP = new Set([
  "IT-21-VB-01",
  "IT-23-AO-14",
  "IT-23-AO-20",
  "IT-25-SO-03",
  "IT-25-SO-01",
  "IT-34-BL-02",
  "IT-34-VI-01",
  "IT-36-UD-04",
  "IT-36-UD-01",
]);

/**
 * The address of the bulletin of micro-region `id` on day `day`, per service, in German and English (REQ-941 to
 * REQ-943, REQ-946). Written out here rather than taken from links.ts, so a changed address fails the test.
 */
const EXPECTED: Readonly<Record<string, (id: string, day: string, language: "de" | "en") => string>> = (() => {
  const euregio = (id: string, day: string, language: "de" | "en") =>
    `https://${language === "de" ? "lawinen.report" : "avalanche.report"}/bulletin/${day}?region=${id}`;
  const albina = (host: string) => (id: string, day: string, language: "de" | "en") =>
    `https://${host}.lawinen-warnung.eu/bulletin/${day}?language=${language}&region=${id}`;
  // AINEVA: the Euregio's site for a micro-region on its map, else AINEVA's own (REQ-946).
  const aineva = (id: string, day: string, language: "de" | "en") =>
    ON_EUREGIO_MAP.has(id) ? euregio(id, day, language) : `https://bollettini-${language}.aineva.it/bulletin/${day}?region=${id}`;
  return {
    "AT-02": euregio,
    "AT-03": albina("at-03"),
    "AT-04": albina("at-04"),
    "AT-05": albina("at-05"),
    "AT-06": albina("at-06"),
    "AT-07": euregio,
    "AT-08": albina("at-08"),
    CH: (id, _day, language) => `https://whiterisk.ch/${language}/conditions/bulletin?regionId=${id}`,
    "DE-BY": albina("de-by"),
    FR: (id) => `${MF}/${MASSIF_AREA[id] ?? "?"}/risques-avalanche`,
    "IT-21": aineva,
    "IT-23": aineva,
    "IT-25": aineva,
    "IT-25-SO-LI": () => "https://www.livigno.eu/en/avalanche-bulletin",
    "IT-32-BZ": euregio,
    "IT-32-TN": euregio,
    "IT-34": aineva,
    "IT-36": aineva,
    "IT-57": aineva,
    "IT-MeteoMont": () => "https://meteomont.carabinieri.it/home?lang=en",
    // REQ-948: Slovenia's own ALBINA site.
    SI: albina("si"),
  };
})();

/** Reads the shipped boundaries from disk, as the page loads them. */
function diskLookup() {
  return createRegionLookup({
    indexUrl: "avalanche-regions-index.json",
    serviceUrl: (service) => `avalanche-regions-${service}.json`,
    load: async (url) => JSON.parse(readFileSync(resolve(REGIONS_DIR, url), "utf8")) as unknown,
  });
}

/** A synthetic bulletin of `day` for the micro-region: only service, region and day matter for the address. */
function report(place: TestPlace, day: string, tomorrow: boolean, last = false): AvalancheReport {
  return {
    region: { service: place.service, id: place.region },
    tomorrow,
    ...(last ? { last } : {}),
    bulletin: { day, validFrom: "", validUntil: "", regionIds: [place.region] },
  };
}

describe("test places per warning service (REQ-945)", () => {
  it("every service of the shipped boundaries has at least two test places, in different micro-regions", () => {
    for (const service of SERVICES) {
      const places = PLACES.filter((place) => place.service === service);
      expect(places.length, `test places of ${service}`).toBeGreaterThanOrEqual(2);
      const regions = new Set(places.map((place) => place.region));
      if (SINGLE_REGION.has(service)) {
        // Only where the service really has one micro-region.
        const file = JSON.parse(readFileSync(resolve(REGIONS_DIR, `avalanche-regions-${service}.json`), "utf8")) as {
          regions: { id: string }[];
        };
        expect(file.regions.map((region) => region.id), service).toEqual([...regions]);
      } else {
        expect(regions.size, `micro-regions of ${service}`).toBeGreaterThanOrEqual(2);
      }
    }
    // No place of a service the page does not ship, and every service has its expected address here.
    for (const place of PLACES) {
      expect(SERVICES, place.name).toContain(place.service);
      expect(place.regionName.trim(), place.name).not.toBe("");
    }
    expect(Object.keys(EXPECTED).sort()).toEqual([...SERVICES].sort());
    expect(new Set(PLACES.map((place) => place.name)).size).toBe(PLACES.length);
  });

  it("places within 500 m of another micro-region: those take part in the choice by danger level (REQ-947)", async () => {
    // The button links the region found here unless a neighbour's bulletin has a higher danger level that day.
    const NEAR_BORDER: Readonly<Record<string, readonly string[]>> = {
      "Bad Kleinkirchheim": ["AT-02-04-02"],
      Heiligenblut: ["AT-02-02"],
      Semmering: ["AT-06-12", "AT-03-05-01", "AT-06-13-01"],
      Hinterstoder: ["AT-04-03"],
      Schladming: ["AT-06-01"],
      Sölden: ["AT-07-22"],
      "St. Anton am Arlberg": ["AT-07-10"],
      Lech: ["AT-08-03-02"],
      Gargellen: ["AT-08-05-01"],
      Courmayeur: ["IT-23-AO-22"],
    };
    const near: Record<string, string[]> = {};
    for (const place of PLACES) {
      const [own, ...others] = await diskLookup().around(place.lat, place.lon);
      expect(own, place.name).toEqual({ service: place.service, id: place.region });
      if (others.length > 0) near[place.name] = others.map((region) => region.id);
    }
    expect(near).toEqual(NEAR_BORDER);
  });

  for (const place of PLACES) {
    it(`${place.name}: ${place.region} of ${place.service}, link to the region's bulletin`, async () => {
      expect(await diskLookup().find(place.lat, place.lon)).toEqual({ service: place.service, id: place.region });
      const expected = EXPECTED[place.service]!;
      for (const language of ["de", "en"] as const satisfies readonly Language[]) {
        // Tomorrow's bulletin, today's and the last valid one (REQ-944): the day of the bulletin in the address.
        for (const [day, tomorrow, last] of [
          [DAY, true, false],
          ["2026-12-02", false, false],
          ["2026-11-28", false, true],
        ] as const) {
          const link = reportLink(report(place, day, tomorrow, last), language);
          expect(link?.href, `${place.name} ${language} ${day}`).toBe(expected(place.region, day, language));
          expect(link?.provider).toBe(SERVICE_LINKS[place.service]!.name);
        }
      }
      // Region (and day) in the address exactly where links.ts gives the service a region address.
      const href = reportLink(report(place, DAY, true), "de")!.href;
      const address = SERVICE_LINKS[place.service]!.address;
      if (address === "bulletinOfDay") expect(href).toContain(`/bulletin/${DAY}?`);
      if (address === "bulletinOfDay") expect(new URL(href).searchParams.get("region")).toBe(place.region);
      if (address === "regionId") expect(new URL(href).searchParams.get("regionId")).toBe(place.region);
      if (!address || address === "massifArea") expect(href).not.toContain(place.region);
    });
  }
});
