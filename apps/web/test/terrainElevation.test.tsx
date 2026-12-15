// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * REQ-952: the elevation of every place comes from the elevation API (terrain model) at its coordinates, also for a hit
 * of the place search. The search's elevation (GeoNames) only stands in when the API has no value; places stored with
 * an elevation that may come from the search (favourites, the place shown last) ask the API again; the forecast request
 * carries no elevation.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NoticesProvider } from "../src/components/ErrorCards.tsx";
import { ConfigProvider, DEFAULT_CONFIG, type Place } from "../src/config/index.ts";
import { I18nProvider } from "../src/i18n/index.ts";
import { LocationPicker, type LocationPickerProps } from "../src/regions/LocationPicker/index.ts";
import { fetchElevation } from "../src/services/geocoding.ts";
import {
  FAVORITES_STORAGE_KEY,
  LAST_PLACE_STORAGE_KEY,
  LocationProvider,
  createForecastLoader,
  fromStoredPlace,
  readLastPlace,
  readStoredFavorites,
  toStoredPlace,
  useLocation,
} from "../src/state/index.ts";
import { resetModelData } from "../src/services/modelData.ts";

/** Salta as the place search (GeoNames) has it: 1,054 m; the terrain model gives 1,178 m at the same point. */
const SALTA_RESULT = { name: "Salta", latitude: -24.7859, longitude: -65.41166, elevation: 1054, country: "Argentina" };
const SALTA = { name: "Salta", lat: -24.7859, lon: -65.41166 };
const SALTA_TERRAIN = 1178;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/**
 * The page's fetch: the place search answers with Salta, the elevation API with `elevation` (`null`: no value; a
 * number: HTTP status of an error). Every request is noted.
 */
function stubOpenMeteo(elevation: { value: number | null } | { status: number }) {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown) => {
      const url = String(input);
      urls.push(url);
      if (url.startsWith("https://geocoding-api.open-meteo.com/")) return jsonResponse({ results: [SALTA_RESULT] });
      if (url.startsWith("https://api.open-meteo.com/v1/elevation")) {
        return "status" in elevation ? jsonResponse({}, elevation.status) : jsonResponse({ elevation: [elevation.value] });
      }
      return jsonResponse({}, 404);
    }),
  );
  return urls;
}

const elevationRequests = (urls: string[]) => urls.filter((url) => url.startsWith("https://api.open-meteo.com/v1/elevation"));

function Probe() {
  const { place } = useLocation();
  return <output data-testid="place">{JSON.stringify(place)}</output>;
}

const currentPlace = () => JSON.parse(screen.getByTestId("place").textContent ?? "{}") as Place;
const shownElevation = () =>
  within(screen.getByRole("region", { name: "Location" })).getByTestId("location-elevation").textContent;

function renderPicker(props: LocationPickerProps = {}) {
  return render(
    <ConfigProvider config={DEFAULT_CONFIG}>
      <I18nProvider browserLanguages={["en"]}>
        <NoticesProvider>
          <LocationProvider>
            <LocationPicker searchDelay={0} {...props} />
            <Probe />
          </LocationProvider>
        </NoticesProvider>
      </I18nProvider>
    </ConfigProvider>,
  );
}

async function searchSalta() {
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "Salta" } });
  const [option] = await screen.findAllByRole("option");
  // The list shows no elevation of the search.
  expect(option!.textContent).toBe("SaltaArgentina");
  fireEvent.click(option!);
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a hit of the place search (REQ-952)", () => {
  it("REQ-952: Salta (GeoNames 1,054 m) asks the elevation API at its coordinates and shows 1,178 m", async () => {
    const urls = stubOpenMeteo({ value: SALTA_TERRAIN });
    renderPicker();
    await searchSalta();
    // Not known until the API answers, as for a point on the map; never the search's 1,054 m.
    expect(shownElevation()).toBe("n/a");
    await waitFor(() => expect(shownElevation()).toBe("1,178 m"));
    expect(currentPlace()).toEqual({ ...SALTA, elevation: SALTA_TERRAIN });
    const [request] = elevationRequests(urls);
    expect(new URL(request!).searchParams.get("latitude")).toBe(String(SALTA.lat));
    expect(new URL(request!).searchParams.get("longitude")).toBe(String(SALTA.lon));
    // Remembered with the mark that its elevation needs no new request.
    expect(JSON.parse(window.localStorage.getItem(LAST_PLACE_STORAGE_KEY)!)).toEqual({
      ...SALTA,
      elevation: SALTA_TERRAIN,
      elevationChecked: true,
    });
  });

  it.each([
    ["without a value (daily limit)", { value: null }],
    ["with an error", { status: 429 }],
  ] as const)("REQ-952: the elevation API %s: the search's 1,054 m stands in", async (_case, answer) => {
    const urls = stubOpenMeteo(answer);
    renderPicker();
    await searchSalta();
    await waitFor(() => expect(shownElevation()).toBe("1,054 m"));
    expect(elevationRequests(urls)).toHaveLength(1);
    expect(currentPlace()).toEqual({ ...SALTA, elevation: 1054, fallbackElevation: 1054 });
    // Remembered as a stand-in: the next visit asks the elevation API again.
    const remembered = JSON.parse(window.localStorage.getItem(LAST_PLACE_STORAGE_KEY)!) as Record<string, unknown>;
    expect(remembered.elevationChecked).toBeUndefined();
    expect(readLastPlace()).toEqual({ ...SALTA, fallbackElevation: 1054 });
  });

  it("REQ-952: the elevation API failing without a stand-in leaves 'n/a'", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    expect(await fetchElevation(SALTA.lat, SALTA.lon)).toBeUndefined();
    renderPicker({
      services: { searchPlaces: async () => [{ ...SALTA }], fetchElevation: async () => undefined },
    });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Salta" } });
    fireEvent.click((await screen.findAllByRole("option"))[0]!);
    await waitFor(() => expect(currentPlace().name).toBe("Salta"));
    expect(shownElevation()).toBe("n/a");
  });
});

describe("places stored before (REQ-952)", () => {
  it("REQ-952: a favourite stored with the search's elevation asks the elevation API again when chosen", async () => {
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify([{ ...SALTA, elevation: 1054 }]));
    const fetchElevationMock = vi.fn(async () => SALTA_TERRAIN);
    renderPicker({ services: { fetchElevation: fetchElevationMock } });
    expect(fetchElevationMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Show favourites" }));
    fireEvent.click(within(screen.getByRole("menu", { hidden: true })).getByRole("menuitem", { name: "Salta", hidden: true }));
    expect(shownElevation()).toBe("n/a");
    await waitFor(() => expect(shownElevation()).toBe("1,178 m"));
    expect(fetchElevationMock).toHaveBeenCalledWith(SALTA.lat, SALTA.lon, expect.anything());
    expect(currentPlace()).toEqual({ ...SALTA, elevation: SALTA_TERRAIN });
  });

  it("REQ-952: the place shown last, stored with the search's elevation, gets the terrain model's at the next load", async () => {
    window.localStorage.setItem(LAST_PLACE_STORAGE_KEY, JSON.stringify({ ...SALTA, elevation: 1054 }));
    const fetchElevationMock = vi.fn(async () => SALTA_TERRAIN);
    renderPicker({ services: { fetchElevation: fetchElevationMock } });
    expect(currentPlace()).toEqual({ ...SALTA, fallbackElevation: 1054 });
    expect(shownElevation()).toBe("n/a");
    await waitFor(() => expect(shownElevation()).toBe("1,178 m"));
    expect(fetchElevationMock).toHaveBeenCalledOnce();
    // Stored with the mark now: the visit after that asks no more.
    expect(JSON.parse(window.localStorage.getItem(LAST_PLACE_STORAGE_KEY)!)).toEqual({
      ...SALTA,
      elevation: SALTA_TERRAIN,
      elevationChecked: true,
    });
    cleanup();
    fetchElevationMock.mockClear();
    renderPicker({ services: { fetchElevation: fetchElevationMock } });
    expect(shownElevation()).toBe("1,178 m");
    expect(fetchElevationMock).not.toHaveBeenCalled();
  });

  it("REQ-952: reads every stored form without breaking it", () => {
    // Before REQ-952: the elevation may come from the search, so it only stands in.
    expect(fromStoredPlace({ ...SALTA, elevation: 1054 })).toEqual({ ...SALTA, fallbackElevation: 1054 });
    // Since then: an elevation of its own, marked; a stand-in shown after the API had none; a hit still waiting.
    expect(fromStoredPlace({ ...SALTA, elevation: 1178, elevationChecked: true })).toEqual({ ...SALTA, elevation: 1178 });
    expect(fromStoredPlace({ ...SALTA, elevation: 1054, fallbackElevation: 1054 })).toEqual({ ...SALTA, fallbackElevation: 1054 });
    expect(fromStoredPlace({ ...SALTA, fallbackElevation: 1054 })).toEqual({ ...SALTA, fallbackElevation: 1054 });
    // Without an elevation nothing changes.
    expect(fromStoredPlace({ ...SALTA })).toEqual(SALTA);
    // Written: the mark only for an elevation of its own.
    expect(toStoredPlace({ ...SALTA, elevation: 1178 })).toEqual({ ...SALTA, elevation: 1178, elevationChecked: true });
    expect(toStoredPlace({ ...SALTA, elevation: 1054, fallbackElevation: 1054 })).toEqual({
      ...SALTA,
      elevation: 1054,
      fallbackElevation: 1054,
    });
    expect(toStoredPlace({ ...SALTA })).toEqual(SALTA);
    // Favourites keep their other fields.
    window.localStorage.setItem(
      FAVORITES_STORAGE_KEY,
      JSON.stringify([
        { ...SALTA, elevation: 1054, mapPoint: true },
        { ...SALTA, name: "Salta 2", elevation: 1178, elevationChecked: true },
      ]),
    );
    expect(readStoredFavorites()).toEqual([
      { ...SALTA, fallbackElevation: 1054, mapPoint: true },
      { ...SALTA, name: "Salta 2", elevation: 1178 },
    ]);
  });
});

describe("the forecast (REQ-952)", () => {
  it("REQ-952: the request to Open-Meteo carries no elevation, also with the place's elevation known", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response('{"type":"FeatureCollection","features":[]}')),
    );
    resetModelData();
    const requests: string[] = [];
    const { createClient } = await import("@graupel/download");
    const client = createClient({
      maxRetries: 0,
      cache: null,
      fetch: async (url) => {
        requests.push(url);
        return new Response(JSON.stringify({ error: true, reason: "test" }), { status: 400 });
      },
    });
    const load = createForecastLoader({ client });
    await expect(
      load({
        location: { name: "Salta", latitude: SALTA.lat, longitude: SALTA.lon, elevation: SALTA_TERRAIN },
        auto: true,
        runSegments: false,
      }),
    ).rejects.toThrow();
    const forecast = requests.filter((url) => url.startsWith("https://api.open-meteo.com/v1/forecast"));
    expect(forecast.length).toBeGreaterThan(0);
    for (const url of requests) {
      expect(new URL(url).searchParams.has("elevation")).toBe(false);
      expect(url).not.toContain(String(SALTA_TERRAIN));
    }
  });
});
