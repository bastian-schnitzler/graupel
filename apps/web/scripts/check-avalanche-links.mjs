#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Live check of the avalanche report links (REQ-945): for every test place of `test/fixtures/avalanche-places.json`
 * it looks up the current bulletin as the page does (today and tomorrow, REQ-921; else the last valid one back to
 * 1 October, REQ-944; code of `src/avalanche/bulletins.ts`), forms the link as the page does in German
 * (`src/avalanche/links.ts`) and, if there is a bulletin, opens the link in headless Chromium and checks that the page
 * shows the place's micro-region: the address after loading still carries the region (`region=` or `regionId=`) and
 * the page shows the region's name (German name of the test place, the bulletin's name, or the id; on ALBINA sites in
 * the box of the selected region on the map). A service without region address (Météo-France, Livigno, Meteomont)
 * only has to load; requests of the page to its own site that the network refuses are noted.
 *
 * Not in CI and not part of `pnpm test`: it calls the services' sites. Run it when changing the links and on request:
 *
 *   pnpm --dir apps/web avalanche:check-links [<table.md>] [--service=AT-05,CH]
 *
 * Results: erreicht, nur Übersicht, keine Daten (no bulletin this season), gesperrt (the network refuses the site,
 * e.g. a proxy answering 403), Fehler. Prints a Markdown table and writes it to the file given (default
 * `<temp dir>/avalanche-links.md`). Exit code 1 if a place with a bulletin ends in "Fehler" (including a region
 * address that does not show the region), else 0.
 *
 * Needs Node ≥ 22.18 (imports the TypeScript sources directly) and Playwright's Chromium (another one:
 * PLAYWRIGHT_CHROMIUM_EXECUTABLE). Behind a proxy (HTTPS_PROXY) browser and bulletin requests go through it.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, request } from "@playwright/test";
import { bulletinUrl, findReport, nextDay } from "../src/avalanche/bulletins.ts";
import { SERVICE_LINKS, reportLink } from "../src/avalanche/links.ts";

const PLACES_FILE = fileURLToPath(new URL("../test/fixtures/avalanche-places.json", import.meta.url));
/** How long a page may take to show the region. */
const PAGE_TIMEOUT_MS = 30_000;

/** A request the network refused (proxy or firewall), not the site. */
class Blocked extends Error {}

const BLOCKED_PATTERN = /ERR_TUNNEL_CONNECTION_FAILED|ERR_PROXY_CONNECTION_FAILED|ERR_CONNECTION_REFUSED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_TIMED_OUT|ERR_ADDRESS_UNREACHABLE|ERR_BLOCKED|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|\b403\b/;

/** Text of an error for the table: one line, no pipes. */
const short = (error) => String(error?.message ?? error).split("\n")[0].replace(/\|/g, "/").slice(0, 160);

/** Whether a string holds `needle`, ignoring case and accents. */
function holds(text, needle) {
  const plain = (value) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  return plain(text).includes(plain(needle));
}

/** Bulletin files through Playwright's request client (it takes the proxy), each URL once. */
function bulletinFetcher(api) {
  const cache = new Map();
  return (url) => {
    let file = cache.get(url);
    if (!file) {
      file = (async () => {
        let response;
        try {
          response = await api.get(url, { timeout: 30_000 });
        } catch (error) {
          throw BLOCKED_PATTERN.test(short(error)) ? new Blocked(`${url}: ${short(error)}`) : error;
        }
        if (response.status() === 404) return null;
        if (response.status() === 403) throw new Blocked(`${url}: 403`);
        if (!response.ok()) throw new Error(`${url}: HTTP ${response.status()}`);
        return response.json();
      })();
      cache.set(url, file);
    }
    return file;
  };
}

/** Names of micro-region `id` in a CAAML document (`bulletins[].regions[]`), if any. */
function namesIn(document, id) {
  const bulletins = Array.isArray(document?.bulletins) ? document.bulletins : [];
  return bulletins
    .flatMap((bulletin) => (Array.isArray(bulletin?.regions) ? bulletin.regions : []))
    .filter((region) => region?.regionID === id && typeof region.name === "string" && region.name.trim() && region.name !== id)
    .map((region) => region.name.trim());
}

/**
 * Names the page may show for the micro-region, from the start: the German name of the test place (eaws-regions, as
 * the ALBINA sites show it), the German copy of the EAWS file of the bulletin's day (`<day>-<service>.de.json`; for some
 * services in their own language), the bulletin's own name and the id. The page adds the names of its own bulletin data
 * while it loads (see `checkPage`).
 */
async function regionNames(place, report, fetchFile) {
  const { id, service } = report.region;
  const names = place.regionName ? [place.regionName] : [];
  for (const day of [report.bulletin.day, nextDay(report.bulletin.day)]) {
    const url = bulletinUrl(day, service).replace(/\.json$/, ".de.json");
    names.push(...namesIn(await fetchFile(url).catch(() => null), id));
  }
  if (report.bulletin.regionName) names.push(report.bulletin.regionName.trim());
  names.push(id);
  return names;
}

/** Second-level domain of a host (`bollettini-de.aineva.it` → `aineva.it`). */
const siteOf = (host) => host.split(".").slice(-2).join(".");

/**
 * Opens the link and judges what the page shows. A region address must keep the region in the address and show the
 * region's name: on ALBINA sites in the box of the selected region on the map (`.bulletin-map-details`), elsewhere
 * anywhere on the page. Names come from `names` and from the bulletin data the page itself loads (CAAML in the page's
 * language, e.g. AINEVA's German names, which the EAWS copy lacks).
 */
async function checkPage(browser, link, report, names) {
  const context = await browser.newContext({ locale: "de-DE" });
  const page = await context.newPage();
  const id = report.region.id;
  const known = [...names];
  const blocked = new Set();
  page.on("response", async (response) => {
    if (!/json/.test(response.headers()["content-type"] ?? "") && !/\.json(\?|$)/.test(response.url())) return;
    try {
      // The page's own names first: they are what it shows.
      known.unshift(...namesIn(await response.json(), id));
    } catch {
      // Not JSON after all, or the page went on.
    }
  });
  page.on("requestfailed", (request) => {
    const host = new URL(request.url()).hostname;
    if (BLOCKED_PATTERN.test(request.failure()?.errorText ?? "") && siteOf(host) === siteOf(new URL(link).hostname)) {
      blocked.add(host);
    }
  });
  try {
    let response;
    for (let attempt = 1; ; attempt += 1) {
      try {
        response = await page.goto(link, { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS });
        break;
      } catch (error) {
        if (BLOCKED_PATTERN.test(short(error))) return { result: "gesperrt", detail: short(error) };
        // A reset or timeout of the site: once more.
        if (attempt >= 2) return { result: "Fehler", detail: short(error) };
      }
    }
    const status = response?.status() ?? 0;
    if (status === 403) return { result: "gesperrt", detail: "403" };
    if (status >= 400) return { result: "Fehler", detail: `HTTP ${status}` };
    const address = SERVICE_LINKS[report.region.service]?.address;
    if (!address || address === "massifArea") {
      await page.waitForLoadState("load", { timeout: PAGE_TIMEOUT_MS }).catch(() => {});
      await page.waitForTimeout(3_000);
      const text = await page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
      const note = blocked.size ? `; Anfragen der Seite gesperrt: ${[...blocked].join(", ")}` : "";
      return text.trim()
        ? { result: "nur Übersicht", detail: `Seite lädt${note}` }
        : { result: "Fehler", detail: `leere Seite${note}` };
    }
    const deadline = Date.now() + PAGE_TIMEOUT_MS;
    const inAddress = (url) => {
      const params = new URL(url).searchParams;
      return params.get("region") === id || params.get("regionId") === id;
    };
    let seen = { box: false, shown: undefined };
    for (;;) {
      seen = await page
        .evaluate(() => {
          const box = document.querySelector(".bulletin-map-details");
          return { box: Boolean(box), text: (box ?? document.body)?.innerText ?? "" };
        })
        .then(({ box, text }) => ({ box, shown: [...new Set(known)].find((name) => holds(text, name)) }))
        .catch(() => ({ box: false, shown: undefined }));
      if (seen.shown && inAddress(page.url())) {
        return { result: "erreicht", detail: `zeigt „${seen.shown}“ ${seen.box ? "im Feld der Region auf der Karte" : "auf der Seite"}` };
      }
      if (Date.now() > deadline) break;
      await page.waitForTimeout(1_000);
    }
    const where = seen.box ? "im Feld der Region auf der Karte" : "auf der Seite";
    return {
      result: "Fehler",
      detail: `${inAddress(page.url()) ? "Region in der Adresse" : `Region nicht mehr in der Adresse (${page.url()})`}, ${seen.shown ? `zeigt „${seen.shown}“ ${where}` : `kein Name (${[...new Set(known)].join(", ")}) ${where}`}`,
    };
  } finally {
    await context.close();
  }
}

/** Kind of the bulletin for the table. */
function bulletinKind(report) {
  if (report.last) return `letzter vom ${report.bulletin.day}`;
  return report.tomorrow ? `morgen ${report.bulletin.day}` : `heute ${report.bulletin.day}`;
}

async function main() {
  const args = process.argv.slice(2);
  const only = args.find((arg) => arg.startsWith("--service="))?.slice("--service=".length).split(",");
  const out = args.find((arg) => !arg.startsWith("--")) ?? join(tmpdir(), "avalanche-links.md");
  const { places } = JSON.parse(readFileSync(PLACES_FILE, "utf8"));
  const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined;
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  const browser = await chromium.launch({ proxy, ...(executablePath ? { executablePath } : {}) });
  const api = await request.newContext({ proxy });
  const fetchFile = bulletinFetcher(api);
  const now = Date.now();
  const rows = [];
  let failed = false;
  try {
    for (const place of places) {
      if (only && !only.includes(place.service)) continue;
      const region = { service: place.service, id: place.region };
      let row;
      try {
        const report = await findReport(region, now, fetchFile);
        const link = report ? reportLink(report, "de") : null;
        if (!report) {
          row = { link: "", result: "keine Daten", detail: "kein Bericht seit 1. Oktober" };
        } else if (!link) {
          row = { link: "", result: "Fehler", detail: "kein Link" };
          failed = true;
        } else {
          const checked = await checkPage(browser, link.href, report, await regionNames(place, report, fetchFile));
          row = { link: link.href, ...checked, detail: `${bulletinKind(report)}; ${checked.detail}` };
          if (checked.result === "Fehler") failed = true;
        }
      } catch (error) {
        row = error instanceof Blocked
          ? { link: "", result: "gesperrt", detail: short(error) }
          : { link: "", result: "Fehler", detail: `Bericht nicht geladen: ${short(error)}` };
      }
      rows.push({ place, ...row });
      console.error(`${place.name}: ${row.result} (${row.detail})`);
    }
  } finally {
    await api.dispose();
    await browser.close();
  }
  const lines = [
    `Live-Prüfung der Lawinenbericht-Links (REQ-945), ${new Date(now).toISOString()}`,
    "",
    "| Ort | Mikroregion | Dienst | Link | Ergebnis |",
    "|---|---|---|---|---|",
    ...rows.map(
      ({ place, link, result, detail }) =>
        `| ${place.name} | ${place.region} | ${SERVICE_LINKS[place.service]?.name ?? place.service} (${place.service}) | ${link ? `<${link}>` : "–"} | ${result}${detail ? ` (${detail})` : ""} |`,
    ),
  ];
  const table = `${lines.join("\n")}\n`;
  writeFileSync(out, table);
  console.log(table);
  console.error(`Tabelle: ${out}`);
  process.exitCode = failed ? 1 : 0;
}

await main();
