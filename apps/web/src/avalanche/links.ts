// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Where the avalanche report button leads (REQ-922, REQ-942, REQ-943, REQ-946): the bulletin of the place's micro-region on the
 * site of the warning service, where the site has an address for it; else the service's page.
 *
 * Language (REQ-941): the language of Graupel where the service's address can carry it (a parameter such as
 * `?language=en`, a path such as `/en` or a host per language); else English where the service offers it; else the
 * service's address without any language. `pages` therefore holds only languages the address really selects.
 *
 * Addresses per service (checked in the browser on 2 December 2026, TASK-487 and TASK-492):
 * - Euregio (Tyrol, South Tyrol, Trentino; software ALBINA): `<host of the language>/bulletin/<day>?region=<id>`
 *   (route `bulletinDate` and query `region` in the ALBINA website's source, gitlab.com/albina-euregio/albina-website).
 *   Carinthia has no such address on its own site; it links to the Euregio's site, which shows its micro-regions too.
 * - AINEVA (REQ-942): the same software and address on its hosts per language (bollettini-de.aineva.it …). Its site
 *   runs an older version that does not mark the region on the map, so a micro-region the Euregio's site shows on its
 *   map links there instead (REQ-946): the Euregio's site holds the AINEVA bulletins too and outlines the region.
 * - Lower and Upper Austria, Salzburg, Styria, Vorarlberg, Bavaria: their ALBINA sites on `<service>.lawinen-warnung.eu`
 *   (at-03, at-04, at-05, at-06, at-08, de-by) with the same address; the language goes in `?language=` (de, en).
 * - Slovenia (ARSO, REQ-948): its ALBINA site si.lawinen-warnung.eu, same address, `?language=` sl, de, it or en
 *   (fr falls back to the browser's language there, so other languages take English).
 * - SLF: whiterisk `/<language>/conditions/bulletin?regionId=<id>`, without day (the site shows the current bulletin).
 * - Météo-France: no address per massif (the map opens a PDF under a `blob:` address only valid in that tab); the link
 *   opens the page of the massif's area (Alpes du Nord, Alpes du Sud, Pyrénées, Corse) with the map. Massifs per area
 *   as the area pages load them (BRA_<massif>.xml).
 * - Livigno and Meteomont: one page each, without region or day.
 * A service missing here falls back to the website the bulletin names (`source.provider.website`).
 */
import type { Language } from "../i18n/index.ts";
import type { AvalancheReport } from "./bulletins.ts";

type Pages = Partial<Record<Language, string>>;

/**
 * How the address of a micro-region's bulletin is formed from the page: `bulletinOfDay` replaces the path by
 * `/bulletin/<day>` and adds `region` (ALBINA), `regionId` adds `/bulletin` and `regionId` (whiterisk), `massifArea`
 * opens the page of the massif's area (Météo-France).
 */
type Address = "bulletinOfDay" | "regionId" | "massifArea";

interface ServiceLinks {
  /** Short name of the service (the bulletins' own names are long or English, e.g. "AINEVA Provinz Bozen / …"). */
  name: string;
  /** Address per language the address itself selects. */
  pages: Pages;
  /** Address without any language, for a service without English among `pages`. */
  base?: string;
  /** Whether and how the link opens the bulletin of the micro-region; without, the page itself. */
  address?: Address;
  /** Micro-regions that link to the Euregio's site (`EUREGIO`) instead of `pages`, with the same address (REQ-946). */
  onEuregioMap?: ReadonlySet<string>;
}

const EUREGIO: Pages = {
  de: "https://lawinen.report",
  it: "https://valanghe.report",
  en: "https://avalanche.report",
  fr: "https://fr.avalanche.report",
  sl: "https://sl.avalanche.report",
};

const AINEVA: Pages = {
  it: "https://bollettini.aineva.it",
  de: "https://bollettini-de.aineva.it",
  fr: "https://bollettini-fr.aineva.it",
  en: "https://bollettini-en.aineva.it",
};

/**
 * The map of the Euregio's site on a PC, in degrees (REQ-946): on loading, the map fits the outlines of Tyrol, South
 * Tyrol and Trentino plus 0.1 degree (code of the site, v9.5.2); its height limits the zoom, the window's width sets
 * how much shows left and right. For a window of 1920 × 1080 (map 1920 × 538 px, padding 60 px at the top) that is
 * about 4.88 to 18.18° East and 45.57 to 48.12° North. All addresses of the site (lawinen.report, avalanche.report …)
 * show the same frame. The phone shows less; the PC is what counts.
 */
export const EUREGIO_MAP_FRAME = { west: 4.88, south: 45.57, east: 18.18, north: 48.12 } as const;

/**
 * AINEVA micro-regions whose bounding box lies wholly inside `EUREGIO_MAP_FRAME` (REQ-946), from the shipped
 * boundaries (`regions/avalanche-regions-<service>.json`): 48 of 71 on 2 December 2026. test/avalancheLink.test.tsx
 * recomputes the list from those files and fails when it no longer matches.
 */
export const AINEVA_ON_EUREGIO_MAP: ReadonlySet<string> = new Set([
  // Piedmont: Verbano only.
  "IT-21-VB-01",
  "IT-21-VB-02",
  "IT-21-VB-03",
  // Aosta Valley: all but AO-11, AO-12, AO-13, AO-16 and AO-21.
  "IT-23-AO-01",
  "IT-23-AO-02",
  "IT-23-AO-03",
  "IT-23-AO-04",
  "IT-23-AO-05",
  "IT-23-AO-06",
  "IT-23-AO-07",
  "IT-23-AO-08",
  "IT-23-AO-09",
  "IT-23-AO-10",
  "IT-23-AO-14",
  "IT-23-AO-15",
  "IT-23-AO-17",
  "IT-23-AO-18",
  "IT-23-AO-19",
  "IT-23-AO-20",
  "IT-23-AO-22",
  "IT-23-AO-23",
  "IT-23-AO-24",
  "IT-23-AO-25",
  "IT-23-AO-26",
  // Lombardy: all but BS-02 and PV-01.
  "IT-25-BG-01",
  "IT-25-BG-02",
  "IT-25-BS-01",
  "IT-25-CO-01",
  "IT-25-LC-01",
  "IT-25-SO-01",
  "IT-25-SO-02",
  "IT-25-SO-03",
  "IT-25-SO-04",
  "IT-25-VA-01",
  // Veneto: all but VR-01.
  "IT-34-BL-01",
  "IT-34-BL-02",
  "IT-34-BL-03",
  "IT-34-BL-04",
  "IT-34-BL-05",
  "IT-34-BL-06",
  "IT-34-VI-01",
  // Friuli Venezia Giulia: all. Marche: none.
  "IT-36-PN-01",
  "IT-36-PN-02",
  "IT-36-UD-01",
  "IT-36-UD-02",
  "IT-36-UD-03",
  "IT-36-UD-04",
  "IT-36-UD-05",
]);

/** An AINEVA service: its own site, the Euregio's for the micro-regions on the Euregio's map (REQ-942, REQ-946). */
function aineva(name: string): ServiceLinks {
  return { name, pages: AINEVA, address: "bulletinOfDay", onEuregioMap: AINEVA_ON_EUREGIO_MAP };
}

/** A service's ALBINA site on lawinen-warnung.eu, in the languages it offers (German and English by default). */
function albina(name: string, host: string, languages: readonly Language[] = ["de", "en"]): ServiceLinks {
  return {
    name,
    pages: Object.fromEntries(languages.map((language) => [language, `https://${host}/?language=${language}`])),
    address: "bulletinOfDay",
  };
}

/** Météo-France's massifs per area of its mountain pages. */
const MASSIF_AREAS: Readonly<Record<string, readonly number[]>> = {
  "alpes-du-nord": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15],
  "alpes-du-sud": [13, 16, 17, 18, 19, 20, 21, 22, 23],
  pyrenees: [64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74],
  corse: [40, 41],
};

/** Pages of the services of `regions.ts`, by service. */
export const SERVICE_LINKS: Readonly<Record<string, ServiceLinks>> = {
  "AT-02": { name: "LWD Kärnten", pages: EUREGIO, address: "bulletinOfDay" },
  "AT-03": albina("LWD Niederösterreich", "at-03.lawinen-warnung.eu"),
  "AT-04": albina("LWD Oberösterreich", "at-04.lawinen-warnung.eu"),
  "AT-05": albina("LWD Salzburg", "at-05.lawinen-warnung.eu"),
  "AT-06": albina("LWD Steiermark", "at-06.lawinen-warnung.eu"),
  "AT-07": { name: "LWD Tirol", pages: EUREGIO, address: "bulletinOfDay" },
  "AT-08": albina("LWD Vorarlberg", "at-08.lawinen-warnung.eu"),
  CH: {
    name: "SLF",
    pages: {
      de: "https://whiterisk.ch/de/conditions",
      fr: "https://whiterisk.ch/fr/conditions",
      it: "https://whiterisk.ch/it/conditions",
      en: "https://whiterisk.ch/en/conditions",
    },
    address: "regionId",
  },
  "DE-BY": albina("LWD Bayern", "de-by.lawinen-warnung.eu"),
  FR: { name: "Météo-France", pages: {}, base: "https://meteofrance.com/meteo-montagne", address: "massifArea" },
  "IT-21": aineva("AINEVA Piemonte"),
  "IT-23": aineva("AINEVA Valle d'Aosta"),
  "IT-25": aineva("AINEVA Lombardia"),
  "IT-25-SO-LI": {
    name: "Livigno",
    pages: { it: "https://www.livigno.eu/bollettino-valanghe", en: "https://www.livigno.eu/en/avalanche-bulletin" },
  },
  "IT-32-BZ": { name: "Lawinenwarndienst Südtirol", pages: EUREGIO, address: "bulletinOfDay" },
  "IT-32-TN": { name: "Meteotrentino", pages: EUREGIO, address: "bulletinOfDay" },
  "IT-34": aineva("AINEVA Veneto"),
  "IT-36": aineva("AINEVA Friuli Venezia Giulia"),
  "IT-57": aineva("AINEVA Marche"),
  "IT-MeteoMont": {
    name: "Meteomont",
    pages: { it: "https://meteomont.carabinieri.it/home?lang=it", en: "https://meteomont.carabinieri.it/home?lang=en" },
  },
  SI: albina("Slovenija (ARSO)", "si.lawinen-warnung.eu", ["sl", "de", "it", "en"]),
};

export interface ReportLink {
  href: string;
  /** Name of the warning service, for name and tooltip of the button. */
  provider: string;
}

/**
 * The address in `language`, else in English, else without language (REQ-941); for a micro-region on the Euregio's map
 * the Euregio's site (REQ-946).
 */
function pageFor(service: ServiceLinks, language: Language, region: string): string | undefined {
  const pages = service.onEuregioMap?.has(region) ? EUREGIO : service.pages;
  return pages[language] ?? pages.en ?? service.base;
}

/** The address of the micro-region's bulletin on `page`, as the service forms it. */
function regionAddress(page: string, address: Address, report: AvalancheReport): string {
  const url = new URL(page);
  const id = report.region.id;
  if (address === "bulletinOfDay") {
    url.pathname = `/bulletin/${report.bulletin.day}`;
    url.searchParams.set("region", id);
  } else if (address === "regionId") {
    url.pathname = `${url.pathname.replace(/\/$/, "")}/bulletin`;
    url.searchParams.set("regionId", id);
  } else {
    const massif = Number(id.split("-").at(-1));
    const area = Object.entries(MASSIF_AREAS).find(([, massifs]) => massifs.includes(massif))?.[0];
    if (area) url.pathname = `${url.pathname.replace(/\/$/, "")}/${area}/risques-avalanche`;
  }
  return url.href;
}

/** Address and service of a report, in `language` where the service offers it; null without any address. */
export function reportLink(report: AvalancheReport, language: Language): ReportLink | null {
  const service = SERVICE_LINKS[report.region.service];
  const provider = service?.name ?? report.bulletin.provider?.name ?? report.region.service;
  const page = service ? pageFor(service, language, report.region.id) : undefined;
  if (page && service?.address) return { href: regionAddress(page, service.address, report), provider };
  const href = page ?? report.bulletin.provider?.website;
  return href ? { href, provider } : null;
}
