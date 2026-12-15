// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Favourite places (REQ-433): the presets of the configuration until the user marks or unmarks a place,
 * then the user's list, stored in localStorage. Storage errors (private mode, blocked) are ignored.
 * A favourite made from a point picked on the map can be renamed (REQ-489); the name is shown whenever the selected
 * place has its coordinates (`favoriteName`). Until then it has no own name (REQ-536) and is shown by its coordinates.
 * So is a favourite made from a position found by "Current location" (REQ-765): it is kept without the name "My
 * location", also when read from storage.
 *
 * A favourite also keeps the switched models of the weather chain (REQ-936, `switches`; none means the auto chain,
 * as for every favourite stored before). One place can so have several entries, one per set of switches; an entry is
 * the same as another when place and switches are the same (`sameFavorite`). With model switching off the list shows
 * one entry per place, the first (`shownFavorites`), and the star stands for all entries of the place.
 */
import { useCallback, useEffect, useState } from "react";
import type { Place } from "../config/index.ts";
import { parseSwitches, sameSwitches, type ModelSwitch } from "./modelSwitch.ts";
import { fromStoredPlace, isPlace, keptPlace, ownName, samePlace, toStoredPlace } from "./place.ts";

export const FAVORITES_STORAGE_KEY = "graupel.favorites";

/**
 * A favourite place; `mapPoint` marks a point picked on the map (REQ-489), which can be renamed. `switches` are the
 * switched models it opens with (REQ-936), in chain order; left out for the auto chain.
 */
export interface Favorite extends Place {
  mapPoint?: true;
  switches?: ModelSwitch[];
}

/**
 * Whether a favourite is a point picked on the map: marked so, or (stored before the mark existed) without own name
 * (`ownName`: empty, or still the generic name of a map point in one of the languages).
 */
export function isMapPointFavorite(favorite: Favorite): boolean {
  return favorite.mapPoint === true || ownName(favorite) === undefined;
}

/**
 * Only the fields of `Favorite` (`keptPlace`: a position found by "Current location" without its name, REQ-765);
 * `mapPoint` is kept only when it is `true`, `switches` only when they are valid and not empty (REQ-936: else the
 * favourite opens with the auto chain).
 */
export function toFavorite(place: Place & { mapPoint?: unknown; switches?: unknown }): Favorite {
  const result: Favorite = keptPlace(place);
  if (place.mapPoint === true) result.mapPoint = true;
  const switches = parseSwitches(place.switches);
  if (switches && switches.length > 0) result.switches = switches;
  return result;
}

/** Whether two favourites are the same entry: the same place with the same switched models (REQ-936). */
export function sameFavorite(
  a: Pick<Favorite, "lat" | "lon" | "switches">,
  b: Pick<Favorite, "lat" | "lon" | "switches">,
): boolean {
  return samePlace(a, b) && sameSwitches(a.switches, b.switches);
}

/**
 * The entries the list shows (REQ-936): all with model switching on; with it off one entry per place, the first in
 * the list's order (it opens with the auto chain).
 */
export function shownFavorites(favorites: readonly Favorite[], switchOn: boolean): Favorite[] {
  if (switchOn) return [...favorites];
  return favorites.filter((favorite, index) => favorites.findIndex((other) => samePlace(other, favorite)) === index);
}

/**
 * Whether the star of `place` is lit (REQ-936): with `switches` (model switching on) when an entry has the place and
 * these switches; with `null` or nothing (model switching off) when any entry has the place.
 */
export function hasFavorite(
  favorites: readonly Favorite[],
  place: Pick<Place, "lat" | "lon">,
  switches?: readonly ModelSwitch[] | null,
): boolean {
  if (!switches) return favorites.some((item) => samePlace(item, place));
  return favorites.some((item) => samePlace(item, place) && sameSwitches(item.switches, switches));
}

/**
 * The list after a press on the star of `place` (REQ-936). With `switches` (model switching on): the entry with the
 * place and these switches is removed, or, when there is none, added at the end; a further entry of a place takes the
 * name of the place's first entry (so a renamed map point keeps its name). With `null` or nothing (model switching
 * off): every entry of the place is removed, or, when there is none, an entry with the auto chain is added. A place
 * without own name (a point picked on the map, or a position found by "Current location", REQ-765) becomes a map-point
 * favourite.
 */
export function toggleFavorite(
  favorites: readonly Favorite[],
  place: Place,
  switches?: readonly ModelSwitch[] | null,
): Favorite[] {
  if (hasFavorite(favorites, place, switches)) {
    return favorites.filter((item) => (switches ? !sameFavorite(item, { ...place, switches: [...switches] }) : !samePlace(item, place)));
  }
  const first = favorites.find((item) => samePlace(item, place));
  const base = toFavorite({ ...place, switches });
  if (first) {
    base.name = first.name;
    if (first.mapPoint) base.mapPoint = true;
    else delete base.mapPoint;
  }
  const favorite = ownName(base) === undefined ? { ...base, mapPoint: true as const } : base;
  return [...favorites, favorite];
}

/**
 * The own name of a renamed map-point favourite at the place's coordinates (REQ-489), or `undefined` when there is
 * none (no such favourite, or it has no own name yet). With `switches` the entry with these switches comes first
 * (REQ-936: each entry has its own name), else the place's first map-point entry.
 */
export function favoriteName(
  favorites: readonly Favorite[],
  place: Pick<Place, "lat" | "lon">,
  switches?: readonly ModelSwitch[] | null,
): string | undefined {
  const points = favorites.filter((item) => samePlace(item, place) && isMapPointFavorite(item));
  const favorite = (switches ? points.find((item) => sameSwitches(item.switches, switches)) : undefined) ?? points[0];
  return favorite ? ownName(favorite) : undefined;
}

/**
 * The stored favourites, or `null` when nothing (valid) is stored. An elevation stored without the mark of REQ-952
 * (before it, perhaps from the place search) is only the stand-in (`fromStoredPlace`): choosing the favourite asks the
 * elevation API again.
 */
export function readStoredFavorites(): Favorite[] | null {
  try {
    const raw = localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isPlace).map((entry) => toFavorite(fromStoredPlace(entry))) : null;
  } catch {
    return null;
  }
}

export function storeFavorites(favorites: readonly Favorite[]): void {
  try {
    localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(favorites.map(toStoredPlace)));
  } catch {
    // Not stored; the list stays for this visit.
  }
}

/**
 * The favourites after an import (REQ-817): the imported entries are added to the current ones and none is removed.
 * The current list keeps its order; each imported entry that is not a favourite yet is appended in the file's order.
 * An entry counts as the same when `sameFavorite` says so (REQ-936): the place, i.e. its coordinates rounded to four
 * decimals (about 10 m) as for the star in the location picker, and the same switched models. Such an entry is not
 * added twice; the current entry stays as it is, with its name.
 */
export function mergeFavorites(current: readonly Favorite[], imported: readonly Favorite[]): Favorite[] {
  const result = current.map(toFavorite);
  for (const entry of imported) {
    const favorite = toFavorite(entry);
    if (!result.some((item) => sameFavorite(item, favorite))) result.push(favorite);
  }
  return result;
}

/** Window event after `replaceFavorites`; its `detail` is the new list. */
export const FAVORITES_REPLACED_EVENT = "graupel:favorites-replaced";

/** Stores a new list and passes it to every `useFavorites` of the page (e.g. after an import). */
export function replaceFavorites(favorites: readonly Favorite[]): void {
  const next = favorites.map(toFavorite);
  storeFavorites(next);
  announceFavorites(next);
}

/** Passes a stored list to every `useFavorites` of the page, outside React's render (REQ-535). */
function announceFavorites(next: readonly Favorite[]): void {
  const event = () => new CustomEvent<readonly Favorite[]>(FAVORITES_REPLACED_EVENT, { detail: next });
  queueMicrotask(() => window.dispatchEvent(event()));
}

export interface FavoritesApi {
  /** Every stored entry, also the ones the list hides with model switching off (`shownFavorites`). */
  favorites: readonly Favorite[];
  /** Whether the star is lit (`hasFavorite`): `switches` with model switching on, `null` or nothing with it off. */
  isFavorite: (place: Place, switches?: readonly ModelSwitch[] | null) => boolean;
  /** Marks the place or unmarks it (`toggleFavorite`). */
  toggle: (place: Place, switches?: readonly ModelSwitch[] | null) => void;
  /**
   * Gives the entry (the same place with the same switches, REQ-936) a new name (trimmed; an empty name changes
   * nothing). Other entries of the place keep theirs.
   */
  rename: (favorite: Favorite, name: string) => void;
}

/** Favourites of this browser, starting with `presets`. */
export function useFavorites(presets: readonly Place[]): FavoritesApi {
  const [favorites, setFavorites] = useState<readonly Favorite[]>(
    () => readStoredFavorites() ?? presets.map(toFavorite),
  );

  useEffect(() => {
    const onReplaced = (event: Event) => setFavorites((event as CustomEvent<readonly Favorite[]>).detail);
    window.addEventListener(FAVORITES_REPLACED_EVENT, onReplaced);
    return () => window.removeEventListener(FAVORITES_REPLACED_EVENT, onReplaced);
  }, []);

  const isFavorite = useCallback(
    (place: Place, switches?: readonly ModelSwitch[] | null) => hasFavorite(favorites, place, switches),
    [favorites],
  );

  const toggle = useCallback((place: Place, switches?: readonly ModelSwitch[] | null) => {
    setFavorites((current) => {
      const next = toggleFavorite(current, place, switches);
      storeFavorites(next);
      announceFavorites(next);
      return next;
    });
  }, []);

  const rename = useCallback((favorite: Favorite, name: string) => {
    const trimmed = name.trim();
    if (trimmed === "") return;
    setFavorites((current) => {
      if (!current.some((item) => sameFavorite(item, favorite))) return current;
      const next = current.map((item) =>
        sameFavorite(item, favorite) ? { ...item, name: trimmed, mapPoint: true as const } : item,
      );
      storeFavorites(next);
      announceFavorites(next);
      return next;
    });
  }, []);

  return { favorites, isFavorite, toggle, rename };
}
