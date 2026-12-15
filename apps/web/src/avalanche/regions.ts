// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The EAWS micro-region of a place (REQ-921): the boundaries ship with the page (`regions/`, made by
 * `scripts/avalanche-regions.mjs` from eaws-regions, CC0). The index of the services' outlines is loaded first, then
 * only the file of the service whose outline holds the place; services are tried in the index's order (regional ones
 * before Meteomont, Livigno before the rest of Lombardy), the first region holding the place wins.
 *
 * The boundaries are simplified (deviation under 200 m), so neighbouring regions can leave thin gaps: a place in none
 * of them takes the nearest region within `NEAREST_REGION_M`.
 *
 * Places near a border (REQ-947): `around` adds the micro-regions that hold ground within `BORDER_DISTANCE_M` of the
 * place, also of other services and countries; the report then takes the one with the highest danger level. Which
 * region holds a point follows the same order as `find` (regional services before Meteomont, Livigno before the rest of
 * Lombardy), so a Meteomont region under an AINEVA one is no neighbour. Other services' files are loaded only when the
 * place lies within `BORDER_DISTANCE_M` of its own region's edge, or a service before its own in the order comes that
 * close; a place far from every border loads its own file alone, as before.
 */
import indexUrl from "./regions/avalanche-regions-index.json?url";

/** Asset URLs of the services' files, by service. */
export const SERVICE_URLS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>("./regions/avalanche-regions-*.json", { query: "?url", import: "default", eager: true }),
  )
    .filter(([path]) => !path.endsWith("-index.json"))
    .map(([path, url]) => [/avalanche-regions-(.+)\.json$/.exec(path)![1]!, url]),
);

export const REGIONS_INDEX_URL: string = indexUrl;

/** How far a place in no region may lie from the nearest one and still take it (gaps of the simplification). */
export const NEAREST_REGION_M = 300;

/** Up to how far from the place another micro-region takes part in the choice by danger level (REQ-947). */
export const BORDER_DISTANCE_M = 500;

/** A micro-region of a service: e.g. `AT-07-20` of `AT-07`, `CH-3311` (Liechtenstein) of `CH`. */
export interface MicroRegion {
  service: string;
  id: string;
}

/** A polygon: outer ring, then holes; each ring as flat [lon, lat, lon, lat, …]. */
type Polygon = Float64Array[];

interface ServiceEntry {
  service: string;
  bounds: [number, number, number, number];
  outline: string[][];
  name?: string;
  website?: Record<string, string>;
}

interface RegionsIndex {
  outlineMarginM: number;
  maxDeviationM: number;
  services: ServiceEntry[];
}

interface ServiceFile {
  service: string;
  regions: { id: string; polygons: string[][] }[];
}

/** Units per degree of the stored coordinates. */
const SCALE = 10_000;
const METRES_PER_DEGREE = 111_320;

/** Decodes a ring (Google's polyline encoding, 1/10 000 degree, longitude first) to flat [lon, lat, …]. */
export function decodeRing(encoded: string): Float64Array {
  const values: number[] = [];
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
  const ring = new Float64Array(values.length - (values.length % 2));
  let x = 0;
  let y = 0;
  for (let i = 0; i < ring.length; i += 2) {
    x += values[i]!;
    y += values[i + 1]!;
    ring[i] = x / SCALE;
    ring[i + 1] = y / SCALE;
  }
  return ring;
}

/** Whether the point lies inside the closed ring (even–odd rule). */
function inRing(ring: Float64Array, lon: number, lat: number): boolean {
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = ring[i]!;
    const yi = ring[i + 1]!;
    const xj = ring[j]!;
    const yj = ring[j + 1]!;
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Whether the point lies in one of the polygons (inside the outer ring, outside every hole). */
export function inPolygons(polygons: readonly Polygon[], lon: number, lat: number): boolean {
  return polygons.some(
    ([outer, ...holes]) => outer !== undefined && inRing(outer, lon, lat) && !holes.some((hole) => inRing(hole, lon, lat)),
  );
}

/** The nearest point of the polygons' edges: its offset east and north of the point in metres, and its distance. */
interface EdgePoint {
  east: number;
  north: number;
  distance: number;
}

/** Metres per degree of longitude at `lat`. */
const metresPerDegreeLon = (lat: number) => METRES_PER_DEGREE * Math.cos((lat * Math.PI) / 180);

function nearestEdgePoint(polygons: readonly Polygon[], lon: number, lat: number): EdgePoint {
  const kx = metresPerDegreeLon(lat);
  const ky = METRES_PER_DEGREE;
  let nearest: EdgePoint = { east: 0, north: 0, distance: Infinity };
  for (const polygon of polygons) {
    for (const ring of polygon) {
      const n = ring.length;
      for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
        const ax = (ring[j]! - lon) * kx;
        const ay = (ring[j + 1]! - lat) * ky;
        const bx = (ring[i]! - lon) * kx;
        const by = (ring[i + 1]! - lat) * ky;
        const dx = bx - ax;
        const dy = by - ay;
        const length2 = dx * dx + dy * dy;
        const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length2));
        const east = ax + t * dx;
        const north = ay + t * dy;
        const distance = Math.hypot(east, north);
        if (distance < nearest.distance) nearest = { east, north, distance };
      }
    }
  }
  return nearest;
}

/** Distance in metres of the point from the nearest edge of the polygons. */
export function distanceToPolygons(polygons: readonly Polygon[], lon: number, lat: number): number {
  return nearestEdgePoint(polygons, lon, lat).distance;
}

const decodePolygons = (polygons: readonly (readonly string[])[]): Polygon[] =>
  polygons.map((rings) => rings.map(decodeRing));

/** Loads a JSON document of the page (the index, a service's file). */
export type JsonLoader = (url: string, signal?: AbortSignal) => Promise<unknown>;

const defaultLoader: JsonLoader = async (url, signal) => {
  const response = await fetch(url, { signal, priority: "low" } as RequestInit);
  if (!response.ok) throw new Error(`Loading ${url} failed (${response.status})`);
  return (await response.json()) as unknown;
};

type Bounds = [west: number, south: number, east: number, north: number];

interface LoadedRegion {
  id: string;
  polygons: Polygon[];
  bounds: Bounds;
}

interface LoadedService {
  service: string;
  regions: LoadedRegion[];
}

function boundsOf(polygons: readonly Polygon[]): Bounds {
  const bounds: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [outer] of polygons) {
    if (!outer) continue;
    for (let i = 0; i < outer.length; i += 2) {
      bounds[0] = Math.min(bounds[0], outer[i]!);
      bounds[1] = Math.min(bounds[1], outer[i + 1]!);
      bounds[2] = Math.max(bounds[2], outer[i]!);
      bounds[3] = Math.max(bounds[3], outer[i + 1]!);
    }
  }
  return bounds;
}

/** Whether the point lies within `metres` of the bounds. */
function nearBounds([west, south, east, north]: Bounds, lon: number, lat: number, metres: number): boolean {
  const padLat = metres / METRES_PER_DEGREE;
  const padLon = metres / metresPerDegreeLon(lat);
  return lon >= west - padLon && lon <= east + padLon && lat >= south - padLat && lat <= north + padLat;
}

/** The point `east` and `north` metres away from (lon, lat), as [lon, lat]. */
function offset(lon: number, lat: number, east: number, north: number): [number, number] {
  return [lon + east / metresPerDegreeLon(lat), lat + north / METRES_PER_DEGREE];
}

/** Probe points around a place (REQ-947): circles every `BORDER_DISTANCE_M / 5`, each in this many directions. */
const PROBE_DIRECTIONS = 32;
const PROBE_CIRCLES = 5;
/** How far before and behind the nearest edge point of a region the probes for it lie. */
const EDGE_PROBE_M = 30;

interface IndexEntry {
  service: string;
  bounds: [number, number, number, number];
  outline: Polygon[];
}

/** Finds micro-regions; index and service files are kept once loaded (also across places). */
export interface RegionLookup {
  find: (lat: number, lon: number, signal?: AbortSignal) => Promise<MicroRegion | null>;
  /**
   * The micro-region of the place (`find`) first, then every other one holding ground within `BORDER_DISTANCE_M` of
   * it, nearest first (REQ-947); empty outside every region.
   */
  around: (lat: number, lon: number, signal?: AbortSignal) => Promise<MicroRegion[]>;
  /** Services whose file was loaded so far (tests: only the service of the place). */
  loaded: () => string[];
}

export interface RegionLookupOptions {
  load?: JsonLoader;
  /** Asset URL of a service's file (default: the files under `regions/`). */
  serviceUrl?: (service: string) => string | undefined;
  indexUrl?: string;
}

export function createRegionLookup(options: RegionLookupOptions = {}): RegionLookup {
  const load = options.load ?? defaultLoader;
  const serviceUrl = options.serviceUrl ?? ((service: string) => SERVICE_URLS[service]);
  let index: Promise<{ margin: number; services: IndexEntry[] }> | null = null;
  const files = new Map<string, Promise<LoadedService>>();

  const loadIndex = (signal?: AbortSignal) => {
    index ??= load(options.indexUrl ?? REGIONS_INDEX_URL, signal).then(
      (document) => {
        const parsed = document as RegionsIndex;
        if (!parsed || !Array.isArray(parsed.services)) throw new Error("Avalanche regions index without services");
        return {
          margin: parsed.outlineMarginM,
          services: parsed.services.map((entry) => ({
            service: entry.service,
            bounds: entry.bounds,
            outline: decodePolygons(entry.outline),
          })),
        };
      },
      (error: unknown) => {
        index = null;
        throw error;
      },
    );
    return index;
  };

  const loadService = (service: string, signal?: AbortSignal) => {
    let file = files.get(service);
    if (!file) {
      const url = serviceUrl(service);
      if (!url) return Promise.reject(new Error(`No regions of ${service}`));
      file = load(url, signal).then(
        (document) => {
          const parsed = document as ServiceFile;
          return {
            service,
            regions: (parsed.regions ?? []).map((region) => {
              const polygons = decodePolygons(region.polygons);
              return { id: region.id, polygons, bounds: boundsOf(polygons) };
            }),
          };
        },
        (error: unknown) => {
          files.delete(service);
          throw error;
        },
      );
      files.set(service, file);
    }
    return file;
  };

  const find: RegionLookup["find"] = async (lat, lon, signal) => {
    const { margin, services } = await loadIndex(signal);
    const inside = services.filter((entry) => inPolygons(entry.outline, lon, lat));
    // A place just outside a simplified outline (within the margin) may still be in the service's area.
    const near = services.filter((entry) => {
      if (inside.includes(entry)) return false;
      const [west, south, east, north] = entry.bounds;
      const padLat = margin / METRES_PER_DEGREE;
      const padLon = padLat / Math.cos((lat * Math.PI) / 180);
      if (lon < west - padLon || lon > east + padLon || lat < south - padLat || lat > north + padLat) return false;
      return distanceToPolygons(entry.outline, lon, lat) <= margin;
    });
    let nearest: { region: MicroRegion; distance: number } | null = null;
    for (const entry of [...inside, ...near]) {
      const file = await loadService(entry.service, signal);
      for (const region of file.regions) {
        if (inPolygons(region.polygons, lon, lat)) return { service: entry.service, id: region.id };
      }
      for (const region of file.regions) {
        const distance = distanceToPolygons(region.polygons, lon, lat);
        if (distance <= NEAREST_REGION_M && (!nearest || distance < nearest.distance)) {
          nearest = { region: { service: entry.service, id: region.id }, distance };
        }
      }
    }
    return nearest?.region ?? null;
  };

  const around: RegionLookup["around"] = async (lat, lon, signal) => {
    const own = await find(lat, lon, signal);
    if (!own) return [];
    const { margin, services } = await loadIndex(signal);
    const ownFile = await loadService(own.service, signal);
    const ownRegion = ownFile.regions.find((region) => region.id === own.id)!;
    const ownEdge = distanceToPolygons(ownRegion.polygons, lon, lat);
    // A service's ground within BORDER_DISTANCE_M lies within that plus the margin of its simplified outline.
    const reach = BORDER_DISTANCE_M + margin;
    const ownIndex = services.findIndex((entry) => entry.service === own.service);
    const nearServices = services.filter((entry, index) => {
      // Far from its own region's edge, only a service before its own in the order can hold ground near the place.
      if (ownEdge > BORDER_DISTANCE_M && !(index < ownIndex)) return false;
      if (inPolygons(entry.outline, lon, lat)) return true;
      return nearBounds(entry.bounds, lon, lat, reach) && distanceToPolygons(entry.outline, lon, lat) <= reach;
    });
    if (nearServices.length === 0) return [own];

    // The regions that may hold one of the probe points, in the order of `find`.
    const span = BORDER_DISTANCE_M + EDGE_PROBE_M;
    const regions: { service: string; region: LoadedRegion; edge: EdgePoint; inside: boolean }[] = [];
    for (const entry of nearServices) {
      const file = entry.service === own.service ? ownFile : await loadService(entry.service, signal);
      for (const region of file.regions) {
        if (!nearBounds(region.bounds, lon, lat, span)) continue;
        const inside = inPolygons(region.polygons, lon, lat);
        const edge = nearestEdgePoint(region.polygons, lon, lat);
        if (inside || edge.distance <= span) regions.push({ service: entry.service, region, edge, inside });
      }
    }
    // Who holds a point: the first region holding it, as `find` takes it.
    const holder = (pointLon: number, pointLat: number) =>
      regions.find(
        ({ region }) =>
          nearBounds(region.bounds, pointLon, pointLat, 0) && inPolygons(region.polygons, pointLon, pointLat),
      );

    // Probe points: circles around the place, and just before and behind the nearest edge point of each region.
    const probes: [number, number][] = [];
    for (let circle = 1; circle <= PROBE_CIRCLES; circle += 1) {
      const radius = (BORDER_DISTANCE_M * circle) / PROBE_CIRCLES;
      for (let step = 0; step < PROBE_DIRECTIONS; step += 1) {
        const angle = (2 * Math.PI * step) / PROBE_DIRECTIONS;
        probes.push(offset(lon, lat, radius * Math.cos(angle), radius * Math.sin(angle)));
      }
    }
    for (const { edge } of regions) {
      if (edge.distance === 0 || edge.distance > BORDER_DISTANCE_M) continue;
      for (const along of [-EDGE_PROBE_M, EDGE_PROBE_M]) {
        const scale = Math.max(0, edge.distance + along) / edge.distance;
        probes.push(offset(lon, lat, edge.east * scale, edge.north * scale));
      }
    }

    const others = new Map<string, { region: MicroRegion; distance: number }>();
    for (const [pointLon, pointLat] of probes) {
      const found = holder(pointLon, pointLat);
      if (!found || (found.service === own.service && found.region.id === own.id)) continue;
      const distance = found.inside ? 0 : found.edge.distance;
      if (distance > BORDER_DISTANCE_M) continue;
      others.set(`${found.service} ${found.region.id}`, { region: { service: found.service, id: found.region.id }, distance });
    }
    return [own, ...[...others.values()].sort((a, b) => a.distance - b.distance).map(({ region }) => region)];
  };

  return { loaded: () => [...files.keys()], find, around };
}
