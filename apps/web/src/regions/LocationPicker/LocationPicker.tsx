// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Location picker (REQ-433): place search with suggestions, full-screen map, current location by GPS
 * (on button press, DEC-021; at start with GPS as start place, DEC-107) and favourites (split button, REQ-450);
 * below them elevation and coordinates of the place, except on a phone (REQ-573), where place and elevation stand
 * between the day slider's grips (REQ-562).
 * Condensed (REQ-455): no visible heading; the GPS button sits inside the field on the left, an X to empty it on the
 * right; behind the field the map button as an icon, then, set apart, the favourites; behind them, while switched on,
 * the avalanche report button (REQ-922, not on the phone, which has it in its menu). On a PC and a tablet the free room
 * after them shows the loading display, "Loading forecast…" with the turning refresh symbol (REQ-940, REQ-955); on a
 * phone the field's GPS symbol turns while another place or chain loads (REQ-751).
 * The selected place lives in the location state (`useLocation`). A renamed map-point favourite (REQ-489) lends its
 * name to the place whenever the place has its coordinates; a place without own name (a point picked on the map) is
 * named by its coordinates in the active language (REQ-536, `placeLabel`). Errors of the search and the GPS show as cards in the
 * bottom-left corner (REQ-492), not in the region. On the desktop the full-screen map has the same search field and
 * favourites in its top-left corner (REQ-641), with the elevation of the place marked there below them (REQ-673), but
 * no coordinates, not even for a named place (REQ-732). Where the place row's field already names the place by its
 * coordinates, the coordinates do not stand below it a second time; the elevation stays (REQ-673). In the installed app
 * the desktop's place row ends with the history's clock button (REQ-684).
 * The elevation of a place comes from the elevation API (terrain model) at its coordinates, for a hit of the place
 * search as for a point on the map; the search's own elevation only stands in when the API has none (REQ-952).
 * Favourites keep the switched models of the weather chain (REQ-936): the star is lit for the place with the switches
 * that apply now (with model switching off for any entry of the place), and a place chosen from the list opens with
 * the entry's switches or the auto chain.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AvalancheLink } from "../../avalanche/AvalancheLink.tsx";
import { useConfig, type Place } from "../../config/index.ts";
import { useI18n } from "../../i18n/index.ts";
import {
  fetchElevation as defaultFetchElevation,
  searchPlaces as defaultSearchPlaces,
  type PlaceSuggestion,
  type RequestOptions,
  type SearchOptions,
} from "../../services/geocoding.ts";
import {
  isMapPointFavorite,
  placeKey,
  placeLabel,
  samePlace,
  sameSwitches,
  shownFavorites,
  useChainSelection,
  useFavoriteSwitches,
  useFavorites,
  useDeviceClass,
  useLoadingIndicator,
  useLoadingInHeader,
  useLocation,
  useNotices,
  usePhone,
  withFallbackElevation,
  withTerrainElevation,
  type Favorite,
} from "../../state/index.ts";
import { useHeaderStatusRef } from "../../state/headerStatus.tsx";
import { HistorySplitButton } from "../History/HistorySplitButton.tsx";
import { FavoritesSplitButton } from "./FavoritesSplitButton.tsx";
import { MapDialog } from "./MapDialog.tsx";
import { Icon } from "./Icon.tsx";
import { PlaceSearch, gpsErrorNotice } from "./PlaceSearch.tsx";
import { formatCoordinates, formatElevation } from "./format.ts";
import { currentLocationHint, type LocationHint } from "./locationHint.ts";
import "./LocationPicker.css";

/** External services of the picker; tests replace them. */
export interface LocationServices {
  searchPlaces: (query: string, options: SearchOptions) => Promise<PlaceSuggestion[]>;
  fetchElevation: (lat: number, lon: number, options: RequestOptions) => Promise<number | undefined>;
  /** Browser geolocation; `undefined` when the browser has none. */
  geolocation: Geolocation | undefined;
  /** Where this browser allows the location again (REQ-509); default from the user agent. */
  locationHint: () => LocationHint;
}

type FetchElevation = LocationServices["fetchElevation"];

export interface LocationPickerProps {
  services?: Partial<LocationServices>;
  /** Pause after typing before searching, in milliseconds. */
  searchDelay?: number;
  /** At the end of the place row, after the favourites: the phone's menu (REQ-580). */
  end?: ReactNode;
}

function browserGeolocation(): Geolocation | undefined {
  return typeof navigator !== "undefined" && "geolocation" in navigator ? navigator.geolocation : undefined;
}

/**
 * A map-point favourite is selected without own name, so that the place falls back to its coordinates once the
 * favourite is removed; while it is a favourite, its own name is shown.
 */
function favoritePlace(favorite: Favorite): Place {
  return isMapPointFavorite(favorite) ? { ...favorite, name: "" } : favorite;
}

interface PlaceFactsProps {
  place: Place;
  label: string;
  elevation: number | undefined;
  /** Whether the coordinates may stand there at all; the full-screen map has none (REQ-732). */
  withCoordinates?: boolean;
}

/**
 * Elevation and coordinates of a place, below its search field (REQ-433). The coordinates are left out when the field
 * already shows them as the name of a place without own name (REQ-673, REQ-536), and always in the full-screen map
 * (REQ-732); the elevation always stays.
 */
function PlaceFacts({ place, label, elevation, withCoordinates = true }: PlaceFactsProps) {
  const { t, locale } = useI18n();
  const coordinates = formatCoordinates(place.lat, place.lon, locale, t);
  return (
    <dl className="location__facts">
      <div>
        <dt>{t("location.elevation")}</dt>
        <dd data-testid="location-elevation">{formatElevation(elevation, locale, t)}</dd>
      </div>
      {withCoordinates && label !== coordinates && (
        <div>
          <dt>{t("location.coordinates")}</dt>
          <dd data-testid="location-coordinates">{coordinates}</dd>
        </div>
      )}
    </dl>
  );
}

/**
 * Elevation of a place marked in the full-screen map (REQ-673): its own, else fetched from the elevation API as for the
 * place row, also for a hit of the place search (REQ-952), whose elevation from the search only stands in when the API
 * has none. `null` fetches nothing (the place row's place, whose elevation the picker fetches itself). A fetched value
 * goes to `known`, so that the place row has it at once when OK takes the place.
 */
function useMarkedElevation(
  place: Place | null,
  fetchElevation: FetchElevation,
  known: Map<string, number>,
): number | undefined {
  const [fetched, setFetched] = useState<{ place: Place; elevation: number | undefined } | null>(null);
  const fetchRef = useRef(fetchElevation);
  useEffect(() => {
    fetchRef.current = fetchElevation;
  });
  useEffect(() => {
    if (!place || place.elevation !== undefined) return;
    const controller = new AbortController();
    void fetchRef.current(place.lat, place.lon, { signal: controller.signal }).then((elevation) => {
      if (controller.signal.aborted) return;
      if (elevation !== undefined) known.set(placeKey(place), elevation);
      setFetched({ place, elevation });
    });
    return () => controller.abort();
  }, [place, known]);
  if (!place) return undefined;
  if (place.elevation !== undefined) return place.elevation;
  // "n/a" until the API answered; without a value from it the stand-in, if any (REQ-952).
  return fetched?.place === place ? (fetched.elevation ?? place.fallbackElevation) : undefined;
}

interface MapFactsProps {
  /** The place marked in the map. */
  shown: Place;
  /** The place of the place row. */
  current: Place;
  fetchElevation: FetchElevation;
  known: Map<string, number>;
}

/**
 * Elevation of the place marked in the full-screen map, below its search field (REQ-673); no coordinates, also not for
 * a named place (REQ-732).
 */
function MapFacts({ shown, current, fetchElevation, known }: MapFactsProps) {
  const marked = shown === current ? null : shown;
  const fetched = useMarkedElevation(marked, fetchElevation, known);
  return <PlaceFacts place={shown} label="" elevation={marked ? fetched : current.elevation} withCoordinates={false} />;
}

export function LocationPicker({ services, searchDelay = 300, end }: LocationPickerProps) {
  const { t, locale } = useI18n();
  const config = useConfig();
  const { place, setLocation, startGpsError = null } = useLocation();
  const favorites = useFavorites(config.favorites.presets);
  const phone = usePhone();
  const deviceClass = useDeviceClass();
  // REQ-955: on a phone the field's GPS symbol turns into a turning refresh symbol, without text, while the loading
  // indicator shows another place's or another chain's load (REQ-751). On a PC and a tablet the symbol stays; the
  // display stands in this row's free room (the meteogram panel puts it there, REQ-940).
  const loading = useLoadingIndicator();
  const loadingInHeader = useLoadingInHeader();
  const placeLoading = !loadingInHeader && (loading.event === "place" || loading.event === "chain");
  const statusRef = useHeaderStatusRef();
  const searchServices = {
    searchPlaces: services?.searchPlaces ?? defaultSearchPlaces,
    geolocation: services && "geolocation" in services ? services.geolocation : browserGeolocation(),
    locationHint: services?.locationHint ?? currentLocationHint,
  };
  const fetchElevation = services?.fetchElevation ?? defaultFetchElevation;

  // The start with GPS ended on the fallback place (REQ-760): the same card as an error of the GPS button, gone when a
  // late position replaces the place after all.
  const { notify, dismiss } = useNotices();
  const hintRef = useRef(searchServices.locationHint);
  useEffect(() => {
    hintRef.current = searchServices.locationHint;
  });
  const startErrorShown = useRef(false);
  useEffect(() => {
    if (startGpsError !== null) {
      startErrorShown.current = true;
      notify(gpsErrorNotice(startGpsError, hintRef.current));
    } else if (startErrorShown.current) {
      startErrorShown.current = false;
      dismiss("location.gps");
    }
  }, [startGpsError, notify, dismiss]);

  // REQ-936: the switches the favourites compare with (null with model switching off) and the chain to set them in.
  const switches = useFavoriteSwitches();
  const chain = useChainSelection();
  const shownList = shownFavorites(favorites.favorites, switches !== null);

  // Name shown for a place: the own name of a renamed map-point favourite at its coordinates (the entry with the
  // switches now first, REQ-936), else its own name, else its coordinates (REQ-536); a new language re-formats them.
  const nameOf = (target: Place) => placeLabel(target, favorites.favorites, locale, t, switches);
  // An entry of the list is named by itself (REQ-936: each entry of a place has its own name), else by its coordinates.
  const entryLabel = (favorite: Favorite) => placeLabel(favorite, [], locale, t);
  // Short names of the models an entry switches (DEC-204), in chain order; none with model switching off.
  const switchedModelsOf = (favorite: Favorite) =>
    switches === null
      ? []
      : (favorite.switches ?? []).map((entry) => {
          const model = chain.available[entry.model];
          return model?.short_name || model?.name || entry.model;
        });
  const isCurrentEntry = (shown: Place) => (favorite: Favorite) =>
    samePlace(favorite, shown) && (switches === null || sameSwitches(favorite.switches, switches));
  // A favourite chosen in the full-screen map; its switches apply when OK takes its place.
  const mapFavorite = useRef<Favorite | null>(null);

  /**
   * The models after a place was chosen from the favourites (REQ-936): the entry's switches, or the auto chain without
   * them; this goes before keeping the switches at a new place (REQ-935). A stored model without data at the place
   * falls back to the auto chain (`ChainProvider`). Nothing to do with model switching off: the chain is the auto one.
   */
  const applyFavoriteSwitches = (favorite: Favorite) => {
    if (switches !== null) chain.setSwitches(favorite.switches ?? []);
  };

  // Counts the places chosen, so the search field shows the chosen one's name again (`PlaceSearch` resetKey).
  const [chosen, setChosen] = useState(0);
  const [mapOpen, setMapOpen] = useState(false);

  // The latest elevation service, read by the effect without re-running it.
  const elevationRef = useRef(fetchElevation);
  useEffect(() => {
    elevationRef.current = fetchElevation;
  });
  // Elevations fetched for points marked in the full-screen map (REQ-673), by `placeKey`.
  const [knownElevations] = useState(() => new Map<string, number>());

  // Places without elevation (GPS, map points, hits of the place search, stored places whose elevation may come from
  // the search) get it from the elevation API, unless the full-screen map fetched it already for the point it marked
  // (REQ-673). Without a value from the API the elevation of the search (or the one stored) stands in, if there is one
  // (REQ-952); else it stays "n/a".
  useEffect(() => {
    if (place.elevation !== undefined) return;
    const known = knownElevations.get(placeKey(place));
    if (known !== undefined) {
      setLocation(withTerrainElevation(place, known));
      return;
    }
    const controller = new AbortController();
    void elevationRef
      .current(place.lat, place.lon, { signal: controller.signal })
      .then((elevation) => {
        if (controller.signal.aborted) return;
        const next = elevation !== undefined ? withTerrainElevation(place, elevation) : withFallbackElevation(place);
        if (next) setLocation(next);
      });
    return () => controller.abort();
  }, [place, setLocation, knownElevations]);

  const select = (next: Place) => {
    setLocation(next);
    setChosen((count) => count + 1);
  };

  /** The search field (GPS inside, X) for the shown place; `loading` only in the place row (REQ-751). */
  const search = (
    shown: Place,
    resetKey: unknown,
    onPick: (next: Place) => void,
    onLocate: (next: Place) => void,
    loading = false,
  ) => (
    <PlaceSearch
      name={nameOf(shown)}
      resetKey={resetKey}
      services={searchServices}
      searchDelay={searchDelay}
      onPick={onPick}
      onLocate={onLocate}
      loading={loading}
    />
  );

  /**
   * The favourites (split button) for the shown place, if the configuration has them. With model switching on the
   * star stands for the place with the switches now, with it off for every entry of the place (REQ-936).
   */
  const favoritesButton = (shown: Place, onSelect: (favorite: Favorite) => void) =>
    config.favorites.enabled && (
      <FavoritesSplitButton
        place={{ ...shown, name: nameOf(shown) }}
        favorites={shownList}
        isFavorite={favorites.isFavorite(shown, switches)}
        onToggle={() => favorites.toggle(shown, switches)}
        onSelect={onSelect}
        onRename={favorites.rename}
        labelOf={entryLabel}
        switchedModelsOf={switchedModelsOf}
        isCurrent={isCurrentEntry(shown)}
      />
    );

  const mapLabel = t("location.map.open");

  return (
    <section className="region location" data-region="location" aria-label={t("region.location.title")}>
      <div className="location__bar">
        {search(place, chosen, select, select, placeLoading)}
        <button
          type="button"
          className="button button--icon location__map"
          onClick={() => {
            mapFavorite.current = null;
            setMapOpen(true);
          }}
          aria-haspopup="dialog"
          aria-label={mapLabel}
          title={mapLabel}
        >
          <Icon name="map" />
        </button>
        {favoritesButton(place, (favorite) => {
          select(favoritePlace(favorite));
          applyFavoriteSwitches(favorite);
        })}
        {/* The avalanche report behind the favourites (REQ-922, DEC-193); a phone (not a tablet) has it in its menu. */}
        {deviceClass !== "phone" && (
          <AvalancheLink className="button button--icon location__avalanche">{() => <Icon name="avalanche" />}</AvalancheLink>
        )}
        {/*
         * Desktop: the history of the installed app beside the favourites (REQ-684); the phone has it in its menu at the
         * row's end (`end`). So does a tablet showing that menu; with the desktop's header bar instead it has the
         * button here (REQ-731).
         */}
        {end == null && <HistorySplitButton />}
        {/*
         * PC and tablet: the free room up to the buttons on the right (the header bar's language, or a narrow tablet's
         * menu), where the meteogram panel puts "Loading forecast…" with the turning refresh symbol (REQ-940, REQ-955).
         * It takes no room of its own while empty (LocationPicker.css).
         */}
        {loadingInHeader && <div ref={statusRef} className="location__status-slot" data-testid="header-status-slot" />}
        {end}
      </div>

      {!phone && <PlaceFacts place={place} label={nameOf(place)} elevation={place.elevation} />}

      {mapOpen && (
        <MapDialog
          place={place}
          onClose={() => setMapOpen(false)}
          onAccept={(picked) => {
            setMapOpen(false);
            select(picked);
            const favorite = mapFavorite.current;
            mapFavorite.current = null;
            if (favorite && samePlace(favorite, picked)) applyFavoriteSwitches(favorite);
          }}
          // Desktop: search and favourites top left, as in the place row (REQ-641). A hit or a favourite moves the map
          // and its marker there for OK; the current position is taken at once. Below them the elevation of the
          // marked place (REQ-673), without coordinates (REQ-732).
          tools={({ place: shown, pick, accept }) => (
            <>
              <div className="map-dialog__row">
                {search(shown, shown, pick, accept)}
                {favoritesButton(shown, (favorite) => {
                  mapFavorite.current = favorite;
                  pick(favoritePlace(favorite));
                })}
              </div>
              <MapFacts shown={shown} current={place} fetchElevation={fetchElevation} known={knownElevations} />
            </>
          )}
        />
      )}
    </section>
  );
}
