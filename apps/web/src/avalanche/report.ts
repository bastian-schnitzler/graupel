// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The avalanche report of the place in the place field (REQ-921), for the button (REQ-922). Runs only while the button
 * is switched on (REQ-920): then it looks up the place's micro-region and the bulletin of today or tomorrow, else the
 * last one that held for the micro-region in this season (REQ-944, `findReport`). A place within 500 m of another
 * micro-region takes the one with the highest danger level among them (REQ-947, `findReportAround`).
 *
 * Order: after a new place the requests to Open-Meteo go first (the forecast loader reports its first one,
 * `weatherRequests.ts`); the lookup starts after that, with low priority. Where no request goes out (no models chosen,
 * an archived fetch), it starts once the forecast is no longer loading. Failures show no error card; the state says
 * `error` and the button (REQ-922) shows it. A result holds for `REPORT_TTL_MS` at most and is looked up again while
 * the page stays open, so that the button turns to tomorrow once the bulletin is out (around 17:00).
 */
import { createContext, createElement, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useAvalancheButton } from "../state/displaySettings.ts";
import { useForecast } from "../state/forecast.ts";
import { useLocation } from "../state/location.tsx";
import { placeKey } from "../state/place.ts";
import { onWeatherRequest } from "../state/weatherRequests.ts";
import { fetchBulletinFile, findReportAround, type AvalancheReport, type BulletinFetcher } from "./bulletins.ts";
import { createRegionLookup, type RegionLookup } from "./regions.ts";

/** How long a looked-up report holds before it is looked up again (REQ-921). */
export const REPORT_TTL_MS = 15 * 60_000;

export type AvalancheReportState =
  /** The button is switched off: nothing is looked up. */
  | { status: "off" }
  /** Waiting for the weather's requests or for the lookup. */
  | { status: "loading" }
  /** The place lies in no supported warning region. */
  | { status: "outside" }
  /** The region has had no bulletin in this season, since 1 October (REQ-944); holds `REPORT_TTL_MS` like the rest. */
  | { status: "none"; region: AvalancheReport["region"] }
  /** The bulletin of today or tomorrow, or the last one that held (`report.last`, REQ-944). */
  | { status: "ready"; report: AvalancheReport }
  | { status: "error"; error: unknown };

/** Looks up the report of a point; tests hand their own. */
export interface AvalancheLookup {
  regions: RegionLookup;
  fetchBulletin: BulletinFetcher;
  now: () => number;
}

let pageLookup: AvalancheLookup | null = null;
/** The page's lookup: its region files stay loaded across places. */
function defaultLookup(): AvalancheLookup {
  return (pageLookup ??= { regions: createRegionLookup(), fetchBulletin: fetchBulletinFile, now: () => Date.now() });
}

/** Region and report of a place. */
export async function lookUpReport(
  lookup: AvalancheLookup,
  lat: number,
  lon: number,
  signal?: AbortSignal,
): Promise<AvalancheReportState> {
  const regions = await lookup.regions.around(lat, lon, signal);
  const [region] = regions;
  if (!region) return { status: "outside" };
  const report = await findReportAround(regions, lookup.now(), lookup.fetchBulletin, signal);
  return report ? { status: "ready", report } : { status: "none", region };
}

const OFF: AvalancheReportState = { status: "off" };
const AvalancheReportContext = createContext<AvalancheReportState>(OFF);

export interface AvalancheReportProviderProps {
  lookup?: AvalancheLookup;
  children?: ReactNode;
}

interface Outcome {
  point: string;
  state: AvalancheReportState;
}

/** Looks up the report of `useLocation()` while the button is on; put it inside `ForecastProvider`. */
export function AvalancheReportProvider({ lookup, children }: AvalancheReportProviderProps) {
  const enabled = useAvalancheButton();
  const { place } = useLocation();
  const forecast = useForecast();
  const point = placeKey(place);
  const { lat, lon } = place;
  // The place whose weather request went out since it was chosen; or none will: the forecast is not loading.
  const [requested, setRequested] = useState<string | null>(null);
  // A newly chosen place waits for its own request, also when it was the place before last.
  const [chosen, setChosen] = useState(point);
  if (chosen !== point) {
    setChosen(point);
    setRequested(null);
  }
  const weatherFirst = requested === point || forecast.status !== "loading";
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // Counts the looks again after REPORT_TTL_MS.
  const [round, setRound] = useState(0);

  // Subscribed before the forecast's load starts (a child's effects run before its parent's).
  useEffect(() => {
    if (!enabled) return;
    return onWeatherRequest((started) => {
      if (started === point) setRequested(point);
    });
  }, [enabled, point]);

  useEffect(() => {
    if (!enabled || !weatherFirst) return;
    const active = lookup ?? defaultLookup();
    const controller = new AbortController();
    // A macrotask later, so the weather's requests of this turn are on their way first.
    const start = setTimeout(() => {
      lookUpReport(active, lat, lon, controller.signal).then(
        (state) => {
          if (!controller.signal.aborted) setOutcome({ point, state });
        },
        (error: unknown) => {
          if (!controller.signal.aborted) setOutcome({ point, state: { status: "error", error } });
        },
      );
    }, 0);
    const again = setTimeout(() => setRound((count) => count + 1), REPORT_TTL_MS);
    return () => {
      clearTimeout(start);
      clearTimeout(again);
      controller.abort();
    };
  }, [enabled, weatherFirst, lookup, point, lat, lon, round]);

  const value = useMemo<AvalancheReportState>(() => {
    if (!enabled) return OFF;
    // While a new round looks up, the last result of the same place stands.
    return outcome?.point === point ? outcome.state : { status: "loading" };
  }, [enabled, outcome, point]);
  return createElement(AvalancheReportContext.Provider, { value }, children);
}

/** The avalanche report of the place; `off` while the button is switched off or outside the provider. */
export function useAvalancheReport(): AvalancheReportState {
  return useContext(AvalancheReportContext);
}
