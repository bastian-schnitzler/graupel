// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
import type { Place } from "../config/index.ts";
import { MESSAGES } from "../i18n/messages.ts";

/**
 * Names a point picked on the map carried before REQ-536, in every language ("Point on the map", …). A place stored
 * with one of them has no own name.
 */
export const LEGACY_MAP_POINT_NAMES: ReadonlySet<string> = new Set([
  "Point on the map",
  "Punkt auf der Karte",
  "Point sur la carte",
  "Punto sulla mappa",
  "Punt op de kaart",
  "Punkt på kortet",
  "Bod na mapě",
  "Točka na zemljevidu",
]);

/**
 * The own name of a place, or `undefined` when it has none (REQ-536): a point picked on the map has an empty name;
 * one stored earlier still carries the generic name of a map point in one of the languages.
 */
export function ownName(place: Pick<Place, "name">): string | undefined {
  const name = place.name.trim();
  return name === "" || LEGACY_MAP_POINT_NAMES.has(name) ? undefined : place.name;
}

/** Identity of a place: its coordinates rounded to four decimals (about 10 m). */
export function placeKey(place: Pick<Place, "lat" | "lon">): string {
  return `${place.lat.toFixed(4)},${place.lon.toFixed(4)}`;
}

/** Whether two places are at the same point (see `placeKey`). */
export function samePlace(a: Pick<Place, "lat" | "lon">, b: Pick<Place, "lat" | "lon">): boolean {
  return placeKey(a) === placeKey(b);
}

/** Whether a value read from storage or a file is a usable place (a `fallbackElevation` that is no number is ignored). */
export function isPlace(value: unknown): value is Place {
  if (typeof value !== "object" || value === null) return false;
  const { name, lat, lon, elevation } = value as Record<string, unknown>;
  return (
    typeof name === "string" &&
    typeof lat === "number" &&
    Number.isFinite(lat) &&
    Math.abs(lat) <= 90 &&
    typeof lon === "number" &&
    Number.isFinite(lon) &&
    Math.abs(lon) <= 180 &&
    (elevation === undefined || (typeof elevation === "number" && Number.isFinite(elevation)))
  );
}

const finiteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/**
 * Only the fields of `Place` (drops region, country and other extras of a search result); a place without own name
 * gets the empty name (`ownName`).
 */
export function toPlace(place: Place): Place {
  const result: Place = { name: ownName(place) ?? "", lat: place.lat, lon: place.lon };
  if (place.elevation !== undefined) result.elevation = place.elevation;
  if (finiteNumber(place.fallbackElevation)) result.fallbackElevation = place.fallbackElevation;
  return result;
}

/** The place with the elevation the elevation API gave at its coordinates (REQ-952); no stand-in any more. */
export function withTerrainElevation<T extends Place>(place: T, elevation: number): T {
  const result: T = { ...place, elevation };
  delete result.fallbackElevation;
  return result;
}

/**
 * The place once the elevation API had no value (REQ-952): its `fallbackElevation` shown in its stead, or `null`
 * without one (the elevation stays unknown, "n/a").
 */
export function withFallbackElevation<T extends Place>(place: T): T | null {
  return place.fallbackElevation === undefined ? null : { ...place, elevation: place.fallbackElevation };
}

/**
 * Marks a stored place whose `elevation` may be shown as it is (REQ-952): written with every place stored since then
 * that has an elevation of its own (terrain model or configuration), not with one that only shows its stand-in.
 */
export const ELEVATION_CHECKED_KEY = "elevationChecked";

/** A place as stored in `localStorage` (REQ-952): `elevationChecked` when its elevation needs no new request. */
export type StoredPlace<T extends Place = Place> = T & { [ELEVATION_CHECKED_KEY]?: true };

/** A place to store (REQ-952): marked `elevationChecked` when its elevation is its own, not the stand-in. */
export function toStoredPlace<T extends Place>(place: T): StoredPlace<T> {
  const result: StoredPlace<T> = { ...place };
  delete result[ELEVATION_CHECKED_KEY];
  if (place.elevation !== undefined && place.fallbackElevation === undefined) result[ELEVATION_CHECKED_KEY] = true;
  return result;
}

/**
 * A place read from `localStorage` (REQ-952): an elevation stored without `elevationChecked` (stored before, perhaps
 * from the place search, or the stand-in shown after the elevation API had none) is only the stand-in now, so the
 * elevation API is asked again for it; other fields stay as stored.
 */
export function fromStoredPlace<T extends Place>(place: StoredPlace<T>): T {
  const { [ELEVATION_CHECKED_KEY]: checked, ...rest } = place;
  const result = rest as unknown as T;
  if (checked === true && result.elevation !== undefined) {
    delete result.fallbackElevation;
    return result;
  }
  if (result.elevation !== undefined) {
    if (!finiteNumber(result.fallbackElevation)) result.fallbackElevation = result.elevation;
    delete result.elevation;
  }
  return result;
}

/**
 * Names of a position found by "Current location" ("My location", "Mein Standort", …) in every language of the page
 * (REQ-765).
 */
export const GPS_PLACE_NAMES: ReadonlySet<string> = new Set(
  Object.values(MESSAGES).flatMap((messages) => messages["location.gps.placeName"]?.trim() || []),
);

/**
 * A place as a favourite or a later visit has it (REQ-765): `toPlace`, and a position found by "Current location"
 * loses its name ("My location" in any language), since the position is no longer current there; like a place without
 * own name (REQ-536) it is shown by its coordinates. Applied when a favourite is made and when places are read from
 * storage, so ones stored earlier with the name are shown the same way.
 */
export function keptPlace(place: Place): Place {
  const result = toPlace(place);
  if (GPS_PLACE_NAMES.has(result.name.trim())) result.name = "";
  return result;
}
