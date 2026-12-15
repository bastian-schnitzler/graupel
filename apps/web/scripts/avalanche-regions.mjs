#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Boundaries of the avalanche warning regions (REQ-921, DEC-192): fetches the current EAWS micro-regions of the
 * warning services of Germany, Switzerland, Liechtenstein, France, Austria, Italy and Slovenia from eaws-regions (CC0,
 * https://gitlab.com/eaws/eaws-regions), simplifies them and writes one file per service into
 * `src/avalanche/regions/`, with an index of the services' outlines. The page loads the index and then only the file
 * of the service whose outline holds the place; nothing of it while the avalanche report button is switched off.
 *
 * Format of the files (JSON, small enough to ship with the page): every ring is one string in the encoding of Google's
 * polyline algorithm, in units of 1/10 000 degree and in the order longitude, latitude: the first point absolute, each
 * further point as the difference to the one before. A ring is closed implicitly. A polygon is a list of rings (the
 * first the outer one, then the holes). `src/avalanche/regions.ts` reads them.
 *
 * Usage: node scripts/avalanche-regions.mjs [--cache=DIR]   (fetches from GitLab and rewrites src/avalanche/regions/;
 *        with --cache the downloaded files are kept in DIR and taken from there next time)
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const APP_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
export const OUT_DIR = join(APP_DIR, "src", "avalanche", "regions");

/** eaws-regions on GitLab: project and the files used. */
export const SOURCE = {
  project: "eaws/eaws-regions",
  microRegions: (service) => `public/micro-regions/${service}_micro-regions.geojson.json`,
  outline: (service) => `public/outline/${service}_outline.geojson.json`,
};

/**
 * The warning services, in the order a place is looked up (REQ-921): regional services first, Livigno before the rest
 * of Lombardy, Slovenia (REQ-948) before Meteomont, the Meteomont service of the Carabinieri (all of Italy, its outline
 * drawn from convex hulls that reach over the borders) last. Liechtenstein is region CH-3311 of the SLF.
 * Each name is also the service in the file names of the EAWS bulletins (static.avalanche.report/eaws_bulletins).
 */
export const SERVICES = [
  "AT-02",
  "AT-03",
  "AT-04",
  "AT-05",
  "AT-06",
  "AT-07",
  "AT-08",
  "CH",
  "DE-BY",
  "FR",
  "IT-21",
  "IT-23",
  "IT-25-SO-LI",
  "IT-25",
  "IT-32-BZ",
  "IT-32-TN",
  "IT-34",
  "IT-36",
  "IT-57",
  "SI",
  "IT-MeteoMont",
];

/** Services without an outline in eaws-regions: theirs is drawn from their simplified micro-regions. */
const WITHOUT_OUTLINE = new Set(["IT-MeteoMont"]);
/** Outlines that belong to a service as well: Liechtenstein is region CH-3311 of the SLF, its outline separate. */
const MORE_OUTLINES = { CH: ["LI"] };

/** Units per degree of the stored coordinates (1/10 000 degree, about 11 m north–south). */
export const SCALE = 10_000;
/**
 * Simplification of the micro-regions in metres (REQ-921: deviation from the original under 200 m). The Meteomont
 * regions are traced from a grid of some 500 m with steps of that size; they take a larger tolerance.
 */
export const REGION_TOLERANCE_M = { default: 90, "IT-MeteoMont": 160 };
/**
 * Pieces of a micro-region left out, by service (square metres): the Meteomont regions are mountain areas of hundreds of
 * slivers; a place in a valley between them takes the nearest region (page: `NEAREST_REGION_M`).
 */
export const REGION_MIN_AREA_M2 = { "IT-MeteoMont": 1_000_000 };
/** Simplification of the outlines in metres; the page also accepts places up to `OUTLINE_MARGIN_M` outside. */
export const OUTLINE_TOLERANCE_M = 500;
/** Pieces of an outline left out (square metres). */
export const OUTLINE_MIN_AREA_M2 = 5_000_000;
/** How far outside a simplified outline a place may lie and still have its service looked up. */
export const OUTLINE_MARGIN_M = 1_500;

const METRES_PER_DEGREE = 111_320;

/** Projects to metres around `lat0` (equirectangular, good enough within a region). */
function toMetres([lon, lat], lat0) {
  return [lon * METRES_PER_DEGREE * Math.cos((lat0 * Math.PI) / 180), lat * METRES_PER_DEGREE];
}

/** Distance in metres of point `p` from the segment `a`–`b` (all in metres). */
export function segmentDistance(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length2 = dx * dx + dy * dy;
  let t = length2 === 0 ? 0 : ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/**
 * Douglas–Peucker on a closed ring of [lon, lat] (first point repeated at the end or not): keeps the points that lie
 * more than `toleranceM` from the simplified line. Returns the open ring (without the repeated point); fewer than 3
 * points means the ring vanished at this tolerance.
 */
export function simplifyRing(ring, toleranceM) {
  let points = ring;
  if (points.length > 1 && points[0][0] === points.at(-1)[0] && points[0][1] === points.at(-1)[1]) {
    points = points.slice(0, -1);
  }
  if (points.length <= 3) return points.slice();
  const lat0 = points[0][1];
  const metres = points.map((point) => toMetres(point, lat0));
  // Split the closed ring at the point farthest from the first one, so both halves are open lines.
  let far = 0;
  let farDistance = -1;
  for (let i = 1; i < metres.length; i += 1) {
    const distance = Math.hypot(metres[i][0] - metres[0][0], metres[i][1] - metres[0][1]);
    if (distance > farDistance) {
      far = i;
      farDistance = distance;
    }
  }
  const keep = new Uint8Array(metres.length);
  keep[0] = 1;
  keep[far] = 1;
  const stack = [
    [0, far],
    [far, metres.length],
  ];
  while (stack.length) {
    const [first, last] = stack.pop();
    const a = metres[first];
    const b = metres[last % metres.length];
    let worst = -1;
    let worstDistance = toleranceM;
    for (let i = first + 1; i < last; i += 1) {
      const distance = segmentDistance(metres[i], a, b);
      if (distance > worstDistance) {
        worst = i;
        worstDistance = distance;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([first, worst], [worst, last]);
    }
  }
  return points.filter((_point, i) => keep[i] === 1);
}

/** Largest distance in metres of the points of `original` from the closed ring `simplified` (both [lon, lat]). */
export function ringDeviation(original, simplified) {
  if (simplified.length < 2) return Infinity;
  const lat0 = original[0][1];
  const line = simplified.map((point) => toMetres(point, lat0));
  let worst = 0;
  for (const point of original) {
    const p = toMetres(point, lat0);
    let nearest = Infinity;
    for (let i = 0; i < line.length; i += 1) {
      nearest = Math.min(nearest, segmentDistance(p, line[i], line[(i + 1) % line.length]));
      if (nearest <= worst) break;
    }
    worst = Math.max(worst, nearest);
  }
  return worst;
}

/** One signed whole number in the polyline encoding. */
function encodeNumber(value) {
  let rest = value < 0 ? ~(value << 1) : value << 1;
  let out = "";
  while (rest >= 0x20) {
    out += String.fromCharCode((0x20 | (rest & 0x1f)) + 63);
    rest >>= 5;
  }
  return out + String.fromCharCode(rest + 63);
}

/** Encodes an open ring of [lon, lat] (see the file's description); points repeated after rounding are dropped. */
export function encodeRing(ring) {
  let out = "";
  let count = 0;
  let lastX = 0;
  let lastY = 0;
  for (const [lon, lat] of ring) {
    const x = Math.round(lon * SCALE);
    const y = Math.round(lat * SCALE);
    if (count && x === lastX && y === lastY) continue;
    out += encodeNumber(x - lastX) + encodeNumber(y - lastY);
    lastX = x;
    lastY = y;
    count += 1;
  }
  return out;
}

/** Decodes a ring of `encodeRing` back to [lon, lat] (as `decodeRing` in src/avalanche/regions.ts). */
export function decodeRing(encoded) {
  const values = [];
  let shift = 0;
  let result = 0;
  for (let i = 0; i < encoded.length; i += 1) {
    const chunk = encoded.charCodeAt(i) - 63;
    result |= (chunk & 0x1f) << shift;
    shift += 5;
    if (chunk < 0x20) {
      values.push(result & 1 ? ~(result >> 1) : result >> 1);
      shift = 0;
      result = 0;
    }
  }
  const ring = [];
  let x = 0;
  let y = 0;
  for (let i = 0; i + 1 < values.length; i += 2) {
    x += values[i];
    y += values[i + 1];
    ring.push([x / SCALE, y / SCALE]);
  }
  return ring;
}

/** Number of points of an encoded ring. */
function pointCount(encoded) {
  return decodeRing(encoded).length;
}

/** Convex hull of points [lon, lat] (monotone chain), as an open ring. */
export function convexHull(points) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length < 3) return sorted;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const point of sorted) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), point) <= 0) lower.pop();
    lower.push(point);
  }
  const upper = [];
  for (const point of sorted.reverse()) {
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), point) <= 0) upper.pop();
    upper.push(point);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** The polygons of a GeoJSON geometry (Polygon or MultiPolygon) as lists of rings. */
export function polygonsOf(geometry) {
  if (!geometry) return [];
  if (geometry.type === "Polygon") return [geometry.coordinates];
  if (geometry.type === "MultiPolygon") return geometry.coordinates;
  return [];
}

/** Area in square metres enclosed by a ring of [lon, lat]. */
export function ringArea(ring) {
  if (ring.length < 3) return 0;
  const lat0 = ring[0][1];
  const metres = ring.map((point) => toMetres(point, lat0));
  let twice = 0;
  for (let i = 0; i < metres.length; i += 1) {
    const [x1, y1] = metres[i];
    const [x2, y2] = metres[(i + 1) % metres.length];
    twice += x1 * y2 - x2 * y1;
  }
  return Math.abs(twice) / 2;
}

/**
 * Simplifies the polygons of a geometry. Pieces smaller than `minAreaM2` are left out (the Meteomont regions consist of
 * hundreds of slivers; the page takes the nearest region for a place just outside, see `nearestRegion`), and so is a
 * ring that vanishes at the tolerance, an outer ring with its polygon. A region keeps its largest piece in any case.
 * Returns the encoded polygons and the largest deviation in metres (rounding included) of the rings kept.
 */
export function simplifyPolygons(polygons, toleranceM, minAreaM2 = 0) {
  const encoded = [];
  let deviation = 0;
  const largest = polygons.reduce(
    (best, rings) => (ringArea(rings[0]) > (best ? ringArea(best[0]) : -1) ? rings : best),
    undefined,
  );
  for (const rings of polygons) {
    if (rings !== largest && ringArea(rings[0]) < minAreaM2) continue;
    let ring = encodeRing(simplifyRing(rings[0], toleranceM));
    if (pointCount(ring) < 3 && rings === largest) {
      // The region's only or largest piece is smaller than the tolerance: keep it coarsely.
      ring = encodeRing(simplifyRing(rings[0], toleranceM / 8));
    }
    if (pointCount(ring) < 3) continue;
    const polygon = [ring];
    deviation = Math.max(deviation, ringDeviation(rings[0], decodeRing(ring)));
    for (const hole of rings.slice(1)) {
      if (ringArea(hole) < minAreaM2) continue;
      const simple = encodeRing(simplifyRing(hole, toleranceM));
      if (pointCount(simple) < 3) continue;
      polygon.push(simple);
      deviation = Math.max(deviation, ringDeviation(hole, decodeRing(simple)));
    }
    encoded.push(polygon);
  }
  return { polygons: encoded, deviation };
}

/** Bounding box [west, south, east, north] of encoded polygons. */
export function boundsOf(polygons) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const polygon of polygons) {
    for (const [lon, lat] of decodeRing(polygon[0])) {
      box[0] = Math.min(box[0], lon);
      box[1] = Math.min(box[1], lat);
      box[2] = Math.max(box[2], lon);
      box[3] = Math.max(box[3], lat);
    }
  }
  return box;
}

/** Whether a micro-region is valid on `day` (YYYY-MM-DD): started, not ended. */
export function currentRegion(properties, day) {
  if (!properties || typeof properties.id !== "string") return false;
  if (properties.start_date && properties.start_date > day) return false;
  if (properties.end_date && properties.end_date <= day) return false;
  return true;
}

/** The service's file: its current micro-regions, simplified. */
export function serviceFile(service, collection, day) {
  const regions = [];
  let deviation = 0;
  for (const feature of collection.features ?? []) {
    if (!currentRegion(feature.properties, day)) continue;
    const tolerance = REGION_TOLERANCE_M[service] ?? REGION_TOLERANCE_M.default;
    const simple = simplifyPolygons(polygonsOf(feature.geometry), tolerance, REGION_MIN_AREA_M2[service] ?? 0);
    deviation = Math.max(deviation, simple.deviation);
    regions.push({ id: feature.properties.id, polygons: simple.polygons });
  }
  regions.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { file: { service, regions }, deviation };
}

/** Website and name of a service from the properties of its outline (`aws`), as far as given. */
function serviceInfo(properties) {
  const aws = Array.isArray(properties?.aws) ? properties.aws[0] : undefined;
  if (!aws) return {};
  const website = {};
  for (const [key, value] of Object.entries(aws.url ?? {})) {
    if (/^[a-z]{2}$/.test(key) && typeof value === "string") website[key] = value;
  }
  return { name: aws.name, website };
}

/** The index entry of a service: outline (simplified), its bounds and the service's name and website. */
export function indexEntry(service, file, outline, more = []) {
  let polygons;
  let info = {};
  if (outline) {
    polygons = [];
    for (const extra of more) {
      for (const feature of extra.features ?? []) {
        polygons.push(...simplifyPolygons(polygonsOf(feature.geometry), OUTLINE_TOLERANCE_M, OUTLINE_MIN_AREA_M2).polygons);
      }
    }
    for (const feature of outline.features ?? []) {
      polygons.push(...simplifyPolygons(polygonsOf(feature.geometry), OUTLINE_TOLERANCE_M, OUTLINE_MIN_AREA_M2).polygons);
      info = { ...info, ...serviceInfo(feature.properties) };
    }
  } else {
    // Without an outline: the convex hull of each region. It holds more than the service covers; the services with
    // an outline come first, and the place is looked up in the service's regions anyway.
    polygons = file.regions.map((region) => [
      encodeRing(convexHull(region.polygons.flatMap((polygon) => decodeRing(polygon[0])))),
    ]);
  }
  return { service, bounds: boundsOf(polygons), outline: polygons, ...info };
}

async function fetchJson(url, cache) {
  const cached = cache ? join(cache, url.split("/").at(-1)) : null;
  if (cached && existsSync(cached)) return JSON.parse(readFileSync(cached, "utf8"));
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(url);
    if (response.ok) {
      const text = await response.text();
      if (text.trim()) {
        if (cached) writeFileSync(cached, text);
        return JSON.parse(text);
      }
    }
    if (attempt >= 5) throw new Error(`${url}: HTTP ${response.status}`);
    await new Promise((resolve) => setTimeout(resolve, 2_000 * attempt));
  }
}

async function main() {
  const day = new Date().toISOString().slice(0, 10);
  const cache = process.argv.find((arg) => arg.startsWith("--cache="))?.slice("--cache=".length);
  if (cache) mkdirSync(cache, { recursive: true });
  const project = encodeURIComponent(SOURCE.project);
  const head = await fetchJson(`https://gitlab.com/api/v4/projects/${project}/repository/commits/master`);
  const raw = (path) => `https://gitlab.com/${SOURCE.project}/-/raw/${head.id}/${path}`;
  mkdirSync(OUT_DIR, { recursive: true });
  for (const name of readdirSync(OUT_DIR)) rmSync(join(OUT_DIR, name));
  const services = [];
  let deviation = 0;
  let total = 0;
  for (const service of SERVICES) {
    const collection = await fetchJson(raw(SOURCE.microRegions(service)), cache);
    const built = serviceFile(service, collection, day);
    deviation = Math.max(deviation, built.deviation);
    const outline = WITHOUT_OUTLINE.has(service) ? null : await fetchJson(raw(SOURCE.outline(service)), cache);
    const more = [];
    for (const extra of MORE_OUTLINES[service] ?? []) more.push(await fetchJson(raw(SOURCE.outline(extra)), cache));
    services.push(indexEntry(service, built.file, outline, more));
    const text = JSON.stringify(built.file);
    total += text.length;
    writeFileSync(join(OUT_DIR, `avalanche-regions-${service}.json`), `${text}\n`);
    console.log(`${service}: ${built.file.regions.length} regions, ${Math.round(text.length / 1024)} KB`);
  }
  const index = {
    source: `https://gitlab.com/${SOURCE.project}/-/tree/${head.id}`,
    license: "CC0-1.0",
    day,
    regionToleranceM: REGION_TOLERANCE_M,
    maxDeviationM: Math.round(deviation),
    outlineMarginM: OUTLINE_MARGIN_M,
    services,
  };
  const text = JSON.stringify(index);
  total += text.length;
  writeFileSync(join(OUT_DIR, "avalanche-regions-index.json"), `${text}\n`);
  console.log(`index: ${Math.round(text.length / 1024)} KB; total ${Math.round(total / 1024)} KB, deviation ${Math.round(deviation)} m`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}
