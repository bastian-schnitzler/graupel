// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * One loading indicator for every load of the forecast (REQ-955). Each cause of a load signs on here with its event and
 * off again when the load ends; no cause draws a loading display of its own. The page reads the one state with
 * `useLoadingIndicator` and shows it at one place per device class:
 *
 * - PC and tablet (`useLoadingInHeader`): the turning refresh symbol with "Loading forecast…" in the middle of the header
 *   row's free room, for every event (MeteogramPanel, `LoadingStatus`); at the first load without a forecast the day
 *   slider, the meteogram and the legend wait until the load has ended.
 * - Phone: at a first load or a reload the day slider's box (REQ-737), at another place or chain only the place field's
 *   turning symbol (REQ-751).
 * - Full-screen view, which has no header row: symbol and text below the model headers' row, in every class.
 *
 * Events: `first`, a first load without a forecast (at the start, after an error) or a reload the user asked for (the
 * refresh button, pulling the page); `place`, another place's forecast while the previous one stands; `chain`, another
 * chain or switched model with new data while the forecast stands (and any future cause that loads the forecast anew).
 * `first` shows at once, `place` and `chain` only after `LOADING_DELAY_MS`, so a rebuild from the answers in memory shows
 * nothing (REQ-497). Several loads at a time show one display until the last one has ended. A load that starts while the
 * display stands (the previous load of a changed chain was just aborted) keeps it standing, so it does not flicker.
 */
import { createContext, createElement, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useTablet } from "./deviceClass.ts";
import { usePhone } from "./phoneLandscape.ts";

/** What a load is for (REQ-955): (1) first load or reload, (2) another place, (3) another chain or model. */
export type LoadingEvent = "first" | "place" | "chain";

/** How long a load of another place or chain runs before the display shows it (REQ-497, REQ-955). */
export const LOADING_DELAY_MS = 400;

/** What the display shows: whether a load is shown, and the event of the shown load that ranks first. */
export interface LoadingIndicatorState {
  shown: boolean;
  /** `first` before `place` before `chain`; null while nothing is shown. */
  event: LoadingEvent | null;
}

/** The central store of the loads (REQ-955). */
export interface LoadingIndicatorStore {
  /** A load of `event` starts; the returned function ends it (calling it again does nothing). */
  begin: (event: LoadingEvent) => () => void;
  getState: () => LoadingIndicatorState;
  subscribe: (listener: () => void) => () => void;
}

const HIDDEN: LoadingIndicatorState = { shown: false, event: null };

/** Order in which the events name the shown state. */
const RANK: readonly LoadingEvent[] = ["first", "place", "chain"];

interface Entry {
  event: LoadingEvent;
  shown: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

/** A new store; `delayMs` is the wait of `place` and `chain` (default `LOADING_DELAY_MS`). */
export function createLoadingIndicator(delayMs = LOADING_DELAY_MS): LoadingIndicatorStore {
  const entries = new Set<Entry>();
  const listeners = new Set<() => void>();
  let state = HIDDEN;
  let pending = false;

  const publish = () => {
    pending = false;
    let event: LoadingEvent | null = null;
    for (const candidate of RANK) {
      if ([...entries].some((entry) => entry.shown && entry.event === candidate)) {
        event = candidate;
        break;
      }
    }
    if (event === state.event) return;
    state = event === null ? HIDDEN : { shown: true, event };
    for (const listener of [...listeners]) listener();
  };

  return {
    begin(event) {
      // Shown at once at a first load, and where the display stands already (a load replaced by the next one).
      const entry: Entry = { event, shown: event === "first" || state.shown };
      entries.add(entry);
      if (!entry.shown) {
        entry.timer = setTimeout(() => {
          entry.timer = undefined;
          entry.shown = true;
          publish();
        }, delayMs);
      }
      publish();
      let ended = false;
      return () => {
        if (ended) return;
        ended = true;
        clearTimeout(entry.timer);
        entries.delete(entry);
        // Told after the running code: a load that starts right after this one ended (an aborted load and its
        // successor in the same render) finds the display still standing.
        if (pending) return;
        pending = true;
        void Promise.resolve().then(publish);
      };
    },
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const LoadingIndicatorContext = createContext<LoadingIndicatorStore | null>(null);

export interface LoadingIndicatorProviderProps {
  /** Own store (tests); default a new one. */
  store?: LoadingIndicatorStore;
  children?: ReactNode;
}

/** Holds the page's store; `ForecastProvider` makes one of its own where there is none around it. */
export function LoadingIndicatorProvider({ store, children }: LoadingIndicatorProviderProps) {
  const [own] = useState(() => store ?? createLoadingIndicator());
  return createElement(LoadingIndicatorContext.Provider, { value: store ?? own }, children);
}

/** The store around, or null without a provider. */
export function useLoadingIndicatorStore(): LoadingIndicatorStore | null {
  return useContext(LoadingIndicatorContext);
}

const noSubscribe = () => () => {};
const hidden = () => HIDDEN;

/** What the one display shows now (REQ-955); without a store nothing. */
export function useLoadingIndicator(): LoadingIndicatorState {
  const store = useContext(LoadingIndicatorContext);
  return useSyncExternalStore(store?.subscribe ?? noSubscribe, store?.getState ?? hidden, store?.getState ?? hidden);
}

/**
 * Signs a load on while `event` is not null and off when it is null again or the component goes (REQ-955): for causes
 * that are no load of `ForecastProvider` itself.
 */
export function useLoadingTask(event: LoadingEvent | null): void {
  const store = useContext(LoadingIndicatorContext);
  useEffect(() => (store && event ? store.begin(event) : undefined), [store, event]);
}

/**
 * Whether the display stands in the header row (REQ-955): on a PC and a tablet, upright and turned; not with the
 * phone's design on a phone (or a desktop window that narrow).
 */
export function useLoadingInHeader(): boolean {
  const phone = usePhone();
  const tablet = useTablet();
  return !phone || tablet;
}
