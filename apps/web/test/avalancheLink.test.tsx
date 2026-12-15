// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * REQ-922: the avalanche report button links to the bulletin of the place's warning service for today or tomorrow, in
 * the language of Graupel where the address can select it, else in English, else without language (REQ-941); a link whose address is known before the click (target _blank,
 * rel noopener); not clickable while the lookup runs; without a bulletin for today or tomorrow to the last one, named so
 * (REQ-944); not there without a bulletin this season (REQ-944 instead of DEC-194). AINEVA micro-regions on the
 * Euregio's map link to the Euregio's site, the others to AINEVA's (REQ-946). Bulletins: the trimmed
 * EAWS copies of 1 and 2 December 2026 (`fixtures/avalanche-bulletins/`).
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SERVICES } from "../scripts/avalanche-regions.mjs";
import { AvalancheLink, bulletinDate } from "../src/avalanche/AvalancheLink.tsx";
import { findBulletin, type AvalancheReport, type BulletinFetcher } from "../src/avalanche/bulletins.ts";
import { AINEVA_ON_EUREGIO_MAP, EUREGIO_MAP_FRAME, SERVICE_LINKS, reportLink } from "../src/avalanche/links.ts";
import { decodeRing, type MicroRegion } from "../src/avalanche/regions.ts";
import { AvalancheReportProvider, type AvalancheLookup } from "../src/avalanche/report.ts";
import { NoticesProvider } from "../src/components/ErrorCards.tsx";
import { ConfigProvider, DEFAULT_CONFIG, type Place } from "../src/config/index.ts";
import { I18nProvider, LANGUAGES, type Language } from "../src/i18n/index.ts";
import { MESSAGES } from "../src/i18n/messages.ts";
import { REGIONS_URL, resetModelData } from "../src/services/modelData.ts";
import {
  ChainProvider,
  ForecastProvider,
  LocationProvider,
  createForecastLoader,
  resetDisplaySettings,
  setAvalancheButton,
} from "../src/state/index.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const BULLETINS_DIR = resolve(HERE, "fixtures/avalanche-bulletins");
const REGIONS_DIR = resolve(HERE, "../src/avalanche/regions");
const MODEL_REGIONS = readFileSync(resolve(HERE, "../../../model-data/regions.geojson"), "utf8");
const fixture = (name: string) => JSON.parse(readFileSync(resolve(BULLETINS_DIR, name), "utf8")) as unknown;

/** The report of a micro-region from a fixture file, as the lookup finds it. */
function report(service: string, id: string, day: string, tomorrow: boolean): AvalancheReport {
  const bulletin = findBulletin(fixture(`${day}-${service}.json`), id, day);
  if (!bulletin) throw new Error(`no bulletin for ${id} on ${day}`);
  return { region: { service, id }, tomorrow, bulletin };
}

/** Every language of Graupel the tests try per service (REQ-941). */
const TRIED: Language[] = ["de", "en", "fr", "it", "sl", "cs"];

describe("address of the bulletin per warning service (REQ-922, REQ-941)", () => {
  it("has a page for every service whose boundaries the page ships, in English or without language", () => {
    expect(Object.keys(SERVICE_LINKS).sort()).toEqual([...SERVICES].sort());
    for (const { pages, base } of Object.values(SERVICE_LINKS)) {
      for (const href of [...Object.values(pages), base].filter(Boolean)) expect(href).toMatch(/^https:\/\//);
      // A language the service lacks takes English, else the address without language: one of them is always there.
      expect(pages.en ?? base).toBeDefined();
      // An address without language only where there is no English (it would never be used).
      if (pages.en) expect(base).toBeUndefined();
    }
  });

  it("language: Graupel's where the address selects it, else English, else the address without language (REQ-941, REQ-943)", () => {
    /** A bulletin of 2 December for the micro-region; only service, region and day matter for the address. */
    const day = (service: string, id: string): AvalancheReport => ({
      region: { service, id },
      tomorrow: true,
      bulletin: { day: "2026-12-02", validFrom: "", validUntil: "", regionIds: [id] },
    });
    const links = (service: string, id: string) =>
      Object.fromEntries(TRIED.map((language) => [language, reportLink(day(service, id), language)?.href]));
    // ALBINA sites on lawinen-warnung.eu: German or English in `?language=`, day and region in the address (REQ-943).
    for (const [service, id, host] of [
      ["AT-03", "AT-03-01", "at-03"],
      ["AT-04", "AT-04-01", "at-04"],
      ["AT-05", "AT-05-14", "at-05"],
      ["AT-06", "AT-06-04-01", "at-06"],
      ["AT-08", "AT-08-03-01", "at-08"],
      ["DE-BY", "DE-BY-43", "de-by"],
    ] as const) {
      const at = (language: string) =>
        `https://${host}.lawinen-warnung.eu/bulletin/2026-12-02?language=${language}&region=${id}`;
      expect(links(service, id), service).toEqual({ de: at("de"), en: at("en"), fr: at("en"), it: at("en"), sl: at("en"), cs: at("en") });
    }
    // Carinthia: its own site links to the Euregio's, which shows its micro-regions; host per language.
    const K = "bulletin/2026-12-02?region=AT-02-04-02";
    expect(links("AT-02", "AT-02-04-02")).toEqual({
      de: `https://lawinen.report/${K}`,
      en: `https://avalanche.report/${K}`,
      fr: `https://fr.avalanche.report/${K}`,
      it: `https://valanghe.report/${K}`,
      sl: `https://sl.avalanche.report/${K}`,
      cs: `https://avalanche.report/${K}`,
    });
    const MM = "https://meteomont.carabinieri.it/home?lang=";
    expect(links("IT-MeteoMont", "IT-MeteoMont-11-2")).toEqual({
      de: `${MM}en`,
      en: `${MM}en`,
      fr: `${MM}en`,
      it: `${MM}it`,
      sl: `${MM}en`,
      cs: `${MM}en`,
    });
    // Météo-France: no address per language: the page of the massif's area, whatever Graupel's language.
    expect(links("FR", "FR-03")).toEqual(
      Object.fromEntries(TRIED.map((language) => [language, "https://meteofrance.com/meteo-montagne/alpes-du-nord/risques-avalanche"])),
    );
    // Euregio: host per language, day and region kept; Czech takes English.
    const E = "bulletin/2026-12-02?region=AT-07-20";
    expect(links("AT-07", "AT-07-20")).toEqual({
      de: `https://lawinen.report/${E}`,
      en: `https://avalanche.report/${E}`,
      fr: `https://fr.avalanche.report/${E}`,
      it: `https://valanghe.report/${E}`,
      sl: `https://sl.avalanche.report/${E}`,
      cs: `https://avalanche.report/${E}`,
    });
  });

  it("Euregio: the bulletin of the day and micro-region, on the site of the language", () => {
    const today = report("AT-07", "AT-07-20", "2026-12-01", false);
    const tomorrow = report("AT-07", "AT-07-20", "2026-12-02", true);
    expect(reportLink(today, "de")).toEqual({
      href: "https://lawinen.report/bulletin/2026-12-01?region=AT-07-20",
      provider: "LWD Tirol",
    });
    expect(reportLink(tomorrow, "de")?.href).toBe("https://lawinen.report/bulletin/2026-12-02?region=AT-07-20");
    expect(reportLink(tomorrow, "it")?.href).toBe("https://valanghe.report/bulletin/2026-12-02?region=AT-07-20");
    expect(reportLink(tomorrow, "en")?.href).toBe("https://avalanche.report/bulletin/2026-12-02?region=AT-07-20");
    expect(reportLink(tomorrow, "fr")?.href).toBe("https://fr.avalanche.report/bulletin/2026-12-02?region=AT-07-20");
    expect(reportLink(tomorrow, "sl")?.href).toBe("https://sl.avalanche.report/bulletin/2026-12-02?region=AT-07-20");
    // Languages the site does not offer take English.
    expect(reportLink(tomorrow, "nl")?.href).toBe("https://avalanche.report/bulletin/2026-12-02?region=AT-07-20");
    const bozen = report("IT-32-BZ", "IT-32-BZ-08-03", "2026-12-02", true);
    expect(reportLink(bozen, "it")).toEqual({
      href: "https://valanghe.report/bulletin/2026-12-02?region=IT-32-BZ-08-03",
      provider: "Lawinenwarndienst Südtirol",
    });
  });

  it("SLF (Switzerland and Liechtenstein): whiterisk's bulletin of the region, in the language, English for the others (REQ-943)", () => {
    for (const [day, tomorrow] of [
      ["2026-12-01", false],
      ["2026-12-02", true],
    ] as const) {
      // whiterisk shows the current bulletin of the region; its address has no day.
      const malbun = report("CH", "CH-3311", day, tomorrow);
      expect(reportLink(malbun, "de")).toEqual({ href: "https://whiterisk.ch/de/conditions/bulletin?regionId=CH-3311", provider: "SLF" });
      expect(reportLink(malbun, "fr")?.href).toBe("https://whiterisk.ch/fr/conditions/bulletin?regionId=CH-3311");
      expect(reportLink(malbun, "it")?.href).toBe("https://whiterisk.ch/it/conditions/bulletin?regionId=CH-3311");
      expect(reportLink(malbun, "en")?.href).toBe("https://whiterisk.ch/en/conditions/bulletin?regionId=CH-3311");
      expect(reportLink(malbun, "cs")?.href).toBe("https://whiterisk.ch/en/conditions/bulletin?regionId=CH-3311");
    }
  });

  it("Salzburg and the other ALBINA services: their site with day and micro-region, today and tomorrow (REQ-943)", () => {
    /** A bulletin of the day for the micro-region; the copies of 1 and 2 December have no Salzburg file. */
    const salzburg = (day: string, tomorrow: boolean): AvalancheReport => ({
      region: { service: "AT-05", id: "AT-05-14" },
      tomorrow,
      bulletin: { day, validFrom: "", validUntil: "", regionIds: ["AT-05-14"] },
    });
    for (const [day, tomorrow] of [
      ["2026-12-01", false],
      ["2026-12-02", true],
    ] as const) {
      const at = (language: string) => `https://at-05.lawinen-warnung.eu/bulletin/${day}?language=${language}&region=AT-05-14`;
      expect(reportLink(salzburg(day, tomorrow), "de")).toEqual({ href: at("de"), provider: "LWD Salzburg" });
      expect(reportLink(salzburg(day, tomorrow), "en")?.href).toBe(at("en"));
      expect(reportLink(salzburg(day, tomorrow), "cs")?.href).toBe(at("en"));
    }
  });

  /** A bulletin of `day` for the micro-region: only service, region and day matter for the address. */
  const synthetic = (service: string, id: string, day: string, tomorrow: boolean, last = false): AvalancheReport => ({
    region: { service, id },
    tomorrow,
    ...(last ? { last } : {}),
    bulletin: { day, validFrom: "", validUntil: "", regionIds: [id] },
  });
  /** Tomorrow's bulletin, today's and the last valid one (REQ-944): the address carries the bulletin's day. */
  const DAYS = [
    ["2026-12-03", true, false],
    ["2026-12-02", false, false],
    ["2026-11-28", false, true],
  ] as const;

  it("AINEVA on the Euregio's map: the Euregio's site of the language, with day and micro-region (REQ-942, REQ-946)", () => {
    // Cortina d'Ampezzo (Veneto) lies wholly inside the Euregio's map.
    for (const [day, tomorrow, last] of DAYS) {
      const cortina = synthetic("IT-34", "IT-34-BL-02", day, tomorrow, last);
      const path = `bulletin/${day}?region=IT-34-BL-02`;
      expect(reportLink(cortina, "de"), day).toEqual({ href: `https://lawinen.report/${path}`, provider: "AINEVA Veneto" });
      expect(reportLink(cortina, "it")?.href).toBe(`https://valanghe.report/${path}`);
      expect(reportLink(cortina, "en")?.href).toBe(`https://avalanche.report/${path}`);
      // Other languages as for Tyrol, South Tyrol and Trentino.
      expect(reportLink(cortina, "fr")?.href).toBe(`https://fr.avalanche.report/${path}`);
      expect(reportLink(cortina, "sl")?.href).toBe(`https://sl.avalanche.report/${path}`);
      expect(reportLink(cortina, "cs")?.href).toBe(`https://avalanche.report/${path}`);
    }
    // Bormio (Lombardy), with the bulletins of 1 and 2 December.
    for (const [day, tomorrow] of [
      ["2026-12-01", false],
      ["2026-12-02", true],
    ] as const) {
      const bormio = report("IT-25", "IT-25-SO-03", day, tomorrow);
      const path = `bulletin/${day}?region=IT-25-SO-03`;
      expect(reportLink(bormio, "it")).toEqual({ href: `https://valanghe.report/${path}`, provider: "AINEVA Lombardia" });
      expect(reportLink(bormio, "de")?.href).toBe(`https://lawinen.report/${path}`);
      expect(reportLink(bormio, "en")?.href).toBe(`https://avalanche.report/${path}`);
    }
  });

  it("AINEVA off the Euregio's map: the bulletin of the day and micro-region on AINEVA's site of the language (REQ-942, REQ-946)", () => {
    // Sestriere (Piedmont) lies south of the Euregio's map.
    for (const [day, tomorrow, last] of DAYS) {
      const sestriere = synthetic("IT-21", "IT-21-TO-03", day, tomorrow, last);
      const path = `bulletin/${day}?region=IT-21-TO-03`;
      expect(reportLink(sestriere, "de"), day).toEqual({ href: `https://bollettini-de.aineva.it/${path}`, provider: "AINEVA Piemonte" });
      expect(reportLink(sestriere, "it")?.href).toBe(`https://bollettini.aineva.it/${path}`);
      expect(reportLink(sestriere, "en")?.href).toBe(`https://bollettini-en.aineva.it/${path}`);
      expect(reportLink(sestriere, "fr")?.href).toBe(`https://bollettini-fr.aineva.it/${path}`);
      // Czech: the site has no Czech version, English it is.
      expect(reportLink(sestriere, "cs")?.href).toBe(`https://bollettini-en.aineva.it/${path}`);
    }
    // Marche: none of its micro-regions is on the map.
    expect(reportLink(synthetic("IT-57", "IT-57-MC-01", "2026-12-03", true), "de")?.href).toBe(
      "https://bollettini-de.aineva.it/bulletin/2026-12-03?region=IT-57-MC-01",
    );
    // Every AINEVA service, not only Lombardy; no other service takes the Euregio's site this way.
    for (const service of ["IT-21", "IT-23", "IT-25", "IT-34", "IT-36", "IT-57"]) {
      expect(SERVICE_LINKS[service]?.address, service).toBe("bulletinOfDay");
      expect(SERVICE_LINKS[service]?.onEuregioMap, service).toBe(AINEVA_ON_EUREGIO_MAP);
    }
    expect(Object.entries(SERVICE_LINKS).filter(([, links]) => links.onEuregioMap).map(([service]) => service).sort()).toEqual(
      ["IT-21", "IT-23", "IT-25", "IT-34", "IT-36", "IT-57"],
    );
  });

  it("the AINEVA micro-regions on the Euregio's map are those whose bounding box lies in the frame, recomputed from the shipped boundaries (REQ-946)", () => {
    const { west, south, east, north } = EUREGIO_MAP_FRAME;
    /** Bounding box [west, south, east, north] of a region's polygons, as the files store them (1/10 000°, lon first). */
    const box = (polygons: string[][]) => {
      const coordinates = polygons.flat().map(decodeRing);
      const lons = coordinates.flatMap((ring) => [...ring].filter((_, i) => i % 2 === 0));
      const lats = coordinates.flatMap((ring) => [...ring].filter((_, i) => i % 2 === 1));
      return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)] as const;
    };
    const regionsOf = (service: string) =>
      (JSON.parse(readFileSync(resolve(REGIONS_DIR, `avalanche-regions-${service}.json`), "utf8")) as {
        regions: { id: string; polygons: string[][] }[];
      }).regions;

    // The frame holds what the site fits the map to: Tyrol, South Tyrol and Trentino plus 0.1 degree.
    const fitted = ["AT-07", "IT-32-BZ", "IT-32-TN"].flatMap((service) => regionsOf(service).map((region) => box(region.polygons)));
    expect(Math.min(...fitted.map((b) => b[0])) - 0.1).toBeGreaterThanOrEqual(west);
    expect(Math.min(...fitted.map((b) => b[1])) - 0.1).toBeGreaterThanOrEqual(south);
    expect(Math.max(...fitted.map((b) => b[2])) + 0.1).toBeLessThanOrEqual(east);
    expect(Math.max(...fitted.map((b) => b[3])) + 0.1).toBeLessThanOrEqual(north);

    const services = Object.entries(SERVICE_LINKS).filter(([, links]) => links.onEuregioMap).map(([service]) => service);
    const all: string[] = [];
    const inside: string[] = [];
    for (const service of services) {
      for (const region of regionsOf(service)) {
        all.push(region.id);
        const [w, s, e, n] = box(region.polygons);
        if (w >= west && s >= south && e <= east && n <= north) inside.push(region.id);
      }
    }
    expect(all.length).toBeGreaterThan(60);
    // Fails when the boundaries change: update AINEVA_ON_EUREGIO_MAP in links.ts to the list computed here.
    expect([...AINEVA_ON_EUREGIO_MAP].sort()).toEqual(inside.sort());
    expect(inside).toContain("IT-34-BL-02");
    expect(inside).toContain("IT-25-SO-03");
    expect(inside).not.toContain("IT-21-TO-03");
  });

  it("Météo-France: the page of the massif's area, as the area pages load the massifs (REQ-943)", () => {
    const chamonix = report("FR", "FR-03", "2026-12-01", false);
    const MF = "https://meteofrance.com/meteo-montagne";
    expect(reportLink(chamonix, "de")).toEqual({ href: `${MF}/alpes-du-nord/risques-avalanche`, provider: "Météo-France" });
    const area = (id: string) =>
      reportLink({ region: { service: "FR", id }, tomorrow: true, bulletin: { day: "2026-12-02", validFrom: "", validUntil: "", regionIds: [id] } }, "fr")?.href;
    expect(area("FR-15")).toBe(`${MF}/alpes-du-nord/risques-avalanche`);
    expect(area("FR-13")).toBe(`${MF}/alpes-du-sud/risques-avalanche`);
    expect(area("FR-23")).toBe(`${MF}/alpes-du-sud/risques-avalanche`);
    expect(area("FR-64")).toBe(`${MF}/pyrenees/risques-avalanche`);
    expect(area("FR-74")).toBe(`${MF}/pyrenees/risques-avalanche`);
    expect(area("FR-41")).toBe(`${MF}/corse/risques-avalanche`);
    // Every massif of the shipped boundaries has its area.
    const shipped = JSON.parse(readFileSync(resolve(HERE, "../src/avalanche/regions/avalanche-regions-FR.json"), "utf8")) as unknown;
    const ids = [...new Set(JSON.stringify(shipped).match(/"FR-\d+"/g) ?? [])].map((id) => id.slice(1, -1));
    expect(ids.length).toBeGreaterThan(30);
    for (const id of ids) expect(area(id), id).toMatch(/\/(alpes-du-nord|alpes-du-sud|pyrenees|corse)\/risques-avalanche$/);
  });

  it("Livigno and Meteomont: the service's page, today as tomorrow", () => {
    const livigno = report("IT-25-SO-LI", "IT-25-SO-LI", "2026-12-02", true);
    expect(reportLink(livigno, "it")?.href).toBe("https://www.livigno.eu/bollettino-valanghe");
    expect(reportLink(livigno, "de")?.href).toBe("https://www.livigno.eu/en/avalanche-bulletin");
    const granSasso = report("IT-MeteoMont", "IT-MeteoMont-11-2", "2026-12-02", true);
    expect(reportLink(granSasso, "en")).toEqual({
      href: "https://meteomont.carabinieri.it/home?lang=en",
      provider: "Meteomont",
    });
  });

  it("Slovenia: its ALBINA site si.lawinen-warnung.eu with day, micro-region and language, English for the others (REQ-948)", () => {
    for (const [day, tomorrow, last] of DAYS) {
      const kranjskaGora = synthetic("SI", "SI-7", day, tomorrow, last);
      const at = (language: string) => `https://si.lawinen-warnung.eu/bulletin/${day}?language=${language}&region=SI-7`;
      expect(reportLink(kranjskaGora, "de"), day).toEqual({ href: at("de"), provider: "Slovenija (ARSO)" });
      expect(reportLink(kranjskaGora, "sl")?.href).toBe(at("sl"));
      expect(reportLink(kranjskaGora, "it")?.href).toBe(at("it"));
      expect(reportLink(kranjskaGora, "en")?.href).toBe(at("en"));
      // The site has no French or Czech version (French shows the browser's language): English.
      expect(reportLink(kranjskaGora, "fr")?.href).toBe(at("en"));
      expect(reportLink(kranjskaGora, "cs")?.href).toBe(at("en"));
    }
    // The real bulletin of 2 December (EAWS file, trimmed) for Bovec's micro-region.
    const bovec = report("SI", "SI-6", "2026-12-02", false);
    expect(reportLink(bovec, "de")).toEqual({
      href: "https://si.lawinen-warnung.eu/bulletin/2026-12-02?language=de&region=SI-6",
      provider: "Slovenija (ARSO)",
    });
  });

  it("a service without entry: the website and name the bulletin gives, else nothing", () => {
    const region: MicroRegion = { service: "HR", id: "HR-1" };
    const bulletin = { day: "2026-12-02", validFrom: "", validUntil: "", regionIds: ["HR-1"] };
    expect(
      reportLink(
        { region, tomorrow: true, bulletin: { ...bulletin, provider: { name: "DHMZ", website: "https://meteo.hr" } } },
        "en",
      ),
    ).toEqual({ href: "https://meteo.hr", provider: "DHMZ" });
    expect(reportLink({ region, tomorrow: true, bulletin }, "en")).toBeNull();
  });
});

describe("the link on the page (REQ-922, DEC-194)", () => {
  /** Region of the point; `pending` holds the lookup until it is resolved. */
  let region: MicroRegion | null = null;
  let pending: { resolve: () => void } | null = null;
  /** The fixtures; a file not there answers 404 (DE-BY: the season has not begun). */
  const fixtureFetch: BulletinFetcher = async (url) => {
    const name = url.split("/").at(-1)!;
    try {
      return fixture(name);
    } catch {
      return null;
    }
  };
  let fetchBulletin = fixtureFetch;

  const lookup: AvalancheLookup = {
    regions: {
      loaded: () => [],
      find: async () => region,
      // The page looks up the region and its neighbours within 500 m (REQ-947); here the region alone.
      around: () =>
        new Promise((done) => {
          pending = { resolve: () => done(region ? [region] : []) };
        }),
    },
    fetchBulletin: (url, signal) => fetchBulletin(url, signal),
    now: () => Date.now(),
  };

  /** Open-Meteo that never answers: the forecast keeps loading, its request has gone out. */
  const openMeteo = vi.fn(
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
      }),
  );

  function renderLink(language: Language = "en", place: Place = { name: "Sölden", lat: 46.966, lon: 11.007 }) {
    return render(
      <ConfigProvider config={DEFAULT_CONFIG}>
        <I18nProvider languages={LANGUAGES} fallbackLanguage={language} browserLanguages={[language]}>
          <NoticesProvider>
            <LocationProvider initial={place}>
              <ChainProvider>
                <ForecastProvider loader={createForecastLoader({ fetch: openMeteo })}>
                  <AvalancheReportProvider lookup={lookup}>
                    <AvalancheLink className="button">{(link) => <span>{link.status}</span>}</AvalancheLink>
                  </AvalancheReportProvider>
                </ForecastProvider>
              </ChainProvider>
            </LocationProvider>
          </NoticesProvider>
        </I18nProvider>
      </ConfigProvider>,
    );
  }

  async function settle() {
    for (let round = 0; round < 4; round += 1) await act(async () => void (await vi.advanceTimersByTimeAsync(20)));
  }

  async function resolveLookup() {
    await act(async () => pending?.resolve());
    await settle();
  }

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 1, 17), toFake: ["setTimeout", "clearTimeout", "Date"] });
    region = { service: "AT-07", id: "AT-07-20" };
    pending = null;
    fetchBulletin = fixtureFetch;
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

  it("switched off: no link", async () => {
    renderLink();
    await settle();
    expect(screen.queryByTestId("avalanche-link")).toBeNull();
  });

  it("while the lookup runs: there, but without address and disabled; then a link to tomorrow's bulletin", async () => {
    act(() => setAvalancheButton(true));
    renderLink("de");
    await settle();
    const waiting = screen.getByTestId("avalanche-link");
    expect(waiting.getAttribute("href")).toBeNull();
    expect(waiting.getAttribute("aria-disabled")).toBe("true");
    expect(waiting.getAttribute("title")).toBe("Lawinenbericht wird gesucht …");

    await resolveLookup();
    const link = screen.getByRole("link", { name: "Lawinenbericht für morgen (LWD Tirol)" });
    expect(link.getAttribute("href")).toBe("https://lawinen.report/bulletin/2026-12-02?region=AT-07-20");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener");
    expect(link.getAttribute("aria-disabled")).toBeNull();
    expect(link.getAttribute("title")).toBe("Lawinenbericht für morgen (LWD Tirol)");
  });

  it("before tomorrow's bulletin is out: today's, named so", async () => {
    vi.setSystemTime(Date.UTC(2026, 11, 1, 15));
    fetchBulletin = async (url) => {
      const name = url.split("/").at(-1)!;
      return name.startsWith("2026-12-01") ? fixture(name) : null;
    };
    act(() => setAvalancheButton(true));
    renderLink("en");
    await settle();
    await resolveLookup();
    const link = screen.getByRole("link", { name: "Avalanche report for today (LWD Tirol)" });
    expect(link.getAttribute("href")).toBe("https://avalanche.report/bulletin/2026-12-01?region=AT-07-20");
  });

  it("no bulletin for today or tomorrow: the last one, named with its day and service, in every language (REQ-944)", async () => {
    // 2 December 2026, 12:00: Météo-France's file of the day holds FR-03's bulletin until 1 December 18:00 only.
    vi.setSystemTime(Date.UTC(2026, 11, 2, 11));
    region = { service: "FR", id: "FR-03" };
    act(() => setAvalancheButton(true));
    renderLink("de", { name: "Chamonix", lat: 45.9237, lon: 6.8694 });
    await settle();
    await resolveLookup();
    const link = screen.getByRole("link", { name: "Letzter Lawinenbericht vom 1.12. (Météo-France)" });
    expect(link.getAttribute("href")).toBe("https://meteofrance.com/meteo-montagne/alpes-du-nord/risques-avalanche");
    expect(link.getAttribute("title")).toBe("Letzter Lawinenbericht vom 1.12. (Météo-France)");
    expect(link.getAttribute("target")).toBe("_blank");
    cleanup();

    // The text exists in every language, with the day in that language's form.
    for (const language of LANGUAGES) {
      const text = MESSAGES[language]["avalanche.link.last"];
      expect(text, language).toMatch(/\{date\}/);
    }
    expect(bulletinDate("2026-12-01", "de-DE")).toBe("1.12.");
    expect(bulletinDate("2026-12-01", "en-GB")).toBe("01/12");
    renderLink("en", { name: "Chamonix", lat: 45.9237, lon: 6.8694 });
    await settle();
    await resolveLookup();
    expect(screen.getByRole("link", { name: "Last avalanche report from 01/12 (Météo-France)" })).toBeTruthy();
  });

  it("outside every warning region, without bulletin this season and after a failure: no link (REQ-944)", async () => {
    act(() => setAvalancheButton(true));
    region = null;
    renderLink("en", { name: "München", lat: 48.1374, lon: 11.5755 });
    await settle();
    await resolveLookup();
    expect(screen.queryByTestId("avalanche-link")).toBeNull();
    cleanup();

    region = { service: "DE-BY", id: "DE-BY-30" };
    renderLink("en", { name: "Garmisch", lat: 47.4917, lon: 11.0955 });
    await settle();
    await resolveLookup();
    expect(screen.queryByTestId("avalanche-link")).toBeNull();
    cleanup();

    region = { service: "AT-07", id: "AT-07-20" };
    fetchBulletin = () => Promise.reject(new Error("offline"));
    renderLink("en");
    await settle();
    await resolveLookup();
    expect(screen.queryByTestId("avalanche-link")).toBeNull();
    expect(screen.queryByTestId("error-card")).toBeNull();
  });
});
