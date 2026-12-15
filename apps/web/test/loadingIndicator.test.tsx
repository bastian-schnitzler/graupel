// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * REQ-955: the one loading indicator of the page (`state/loadingIndicator.tsx`). Every load signs on with its event and
 * off again; a first load or reload shows at once, another place or chain only after LOADING_DELAY_MS (REQ-497), and
 * several loads at a time show one display until the last one has ended. The forecast's loads sign on with the event
 * their cause gives. Where the page shows the state: updatingMessage.test.tsx and the e2e tests.
 */
import type { ForecastResult } from "@graupel/download";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ChainProvider,
  ForecastProvider,
  LOADING_DELAY_MS,
  LoadingIndicatorProvider,
  LocationProvider,
  createLoadingIndicator,
  useChainSelection,
  useForecast,
  useLoadingIndicator,
  useLoadingTask,
  useLocation,
  type ForecastLoader,
  type LoadingEvent,
  type LoadingIndicatorStore,
} from "../src/state/index.ts";
import { forecastFixture } from "./forecastFixture.ts";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.localStorage.clear();
});

/** Lets the store's deferred notice of an ended load run (it waits for the running code, a microtask). */
const flush = () => act(async () => {});

describe("the store (REQ-955)", () => {
  it("REQ-955: a first load shows at once", () => {
    vi.useFakeTimers();
    const store = createLoadingIndicator();
    expect(store.getState()).toEqual({ shown: false, event: null });
    store.begin("first");
    expect(store.getState()).toEqual({ shown: true, event: "first" });
  });

  it.each<LoadingEvent>(["place", "chain"])(
    "REQ-955: a load of another %s that ends within 0.4 s shows nothing; a longer one from 0.4 s on",
    async (event) => {
      vi.useFakeTimers();
      const store = createLoadingIndicator();
      const seen: boolean[] = [];
      store.subscribe(() => seen.push(store.getState().shown));
      expect(LOADING_DELAY_MS).toBe(400);
      const end = store.begin(event);
      vi.advanceTimersByTime(LOADING_DELAY_MS - 1);
      expect(store.getState().shown).toBe(false);
      end();
      await Promise.resolve();
      vi.advanceTimersByTime(LOADING_DELAY_MS);
      expect(store.getState().shown).toBe(false);
      expect(seen).toEqual([]);

      const slow = store.begin(event);
      vi.advanceTimersByTime(LOADING_DELAY_MS - 1);
      expect(store.getState().shown).toBe(false);
      vi.advanceTimersByTime(1);
      expect(store.getState()).toEqual({ shown: true, event });
      slow();
      await Promise.resolve();
      expect(store.getState()).toEqual({ shown: false, event: null });
      expect(seen).toEqual([true, false]);
    },
  );

  it("REQ-955: two loads at a time show one display until the last one has ended", async () => {
    vi.useFakeTimers();
    const store = createLoadingIndicator();
    const changes: string[] = [];
    store.subscribe(() => changes.push(String(store.getState().event)));
    const first = store.begin("first");
    const place = store.begin("place");
    vi.advanceTimersByTime(LOADING_DELAY_MS);
    // One display, named by the first-ranking event.
    expect(store.getState()).toEqual({ shown: true, event: "first" });
    first();
    await Promise.resolve();
    expect(store.getState()).toEqual({ shown: true, event: "place" });
    vi.advanceTimersByTime(5000);
    expect(store.getState().shown).toBe(true);
    place();
    await Promise.resolve();
    expect(store.getState()).toEqual({ shown: false, event: null });
    expect(changes).toEqual(["first", "place", "null"]);
  });

  it("REQ-955: two delayed loads at a time: shown from the first one's 0.4 s until the last one ends", async () => {
    vi.useFakeTimers();
    const store = createLoadingIndicator();
    const chain = store.begin("chain");
    vi.advanceTimersByTime(200);
    const place = store.begin("place");
    vi.advanceTimersByTime(200);
    expect(store.getState()).toEqual({ shown: true, event: "chain" });
    vi.advanceTimersByTime(200);
    expect(store.getState()).toEqual({ shown: true, event: "place" });
    place();
    await Promise.resolve();
    expect(store.getState()).toEqual({ shown: true, event: "chain" });
    chain();
    await Promise.resolve();
    expect(store.getState().shown).toBe(false);
  });

  it("REQ-955: a load that follows an aborted one at once keeps the display standing, without a gap", async () => {
    vi.useFakeTimers();
    const store = createLoadingIndicator();
    const seen: boolean[] = [];
    store.subscribe(() => seen.push(store.getState().shown));
    const before = store.begin("chain");
    vi.advanceTimersByTime(LOADING_DELAY_MS);
    // The chain changes again: the running load is aborted and the next one starts in the same render.
    before();
    const after = store.begin("chain");
    await Promise.resolve();
    expect(store.getState().shown).toBe(true);
    after();
    await Promise.resolve();
    expect(seen).toEqual([true, false]);
  });

  it("REQ-955: ending a load twice ends it once", async () => {
    const store = createLoadingIndicator();
    const end = store.begin("first");
    const other = store.begin("first");
    end();
    end();
    await Promise.resolve();
    expect(store.getState().shown).toBe(true);
    other();
    await Promise.resolve();
    expect(store.getState().shown).toBe(false);
  });
});

/** Shows the hook's state. */
function Display() {
  const { shown, event } = useLoadingIndicator();
  return <output data-testid="display">{shown ? String(event) : "none"}</output>;
}

/** A cause that signs on while `event` is set. */
function Task({ event }: { event: LoadingEvent | null }) {
  useLoadingTask(event);
  return null;
}

describe("useLoadingIndicator and useLoadingTask (REQ-955)", () => {
  it("REQ-955: two causes at a time show one display until the last one ends; a first load at once (fake timers)", async () => {
    vi.useFakeTimers();
    const store = createLoadingIndicator();
    const view = (place: LoadingEvent | null, first: LoadingEvent | null) => (
      <LoadingIndicatorProvider store={store}>
        <Task event={place} />
        <Task event={first} />
        <Display />
      </LoadingIndicatorProvider>
    );
    const { rerender } = render(view(null, null));
    expect(screen.getByTestId("display").textContent).toBe("none");
    rerender(view("place", null));
    act(() => vi.advanceTimersByTime(LOADING_DELAY_MS - 1));
    expect(screen.getByTestId("display").textContent).toBe("none");
    rerender(view("place", "first"));
    expect(screen.getByTestId("display").textContent).toBe("first");
    rerender(view("place", null));
    await flush();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByTestId("display").textContent).toBe("place");
    rerender(view(null, null));
    await flush();
    expect(screen.getByTestId("display").textContent).toBe("none");
  });

  it("REQ-955: without a store the display shows nothing", () => {
    render(<Display />);
    expect(screen.getByTestId("display").textContent).toBe("none");
  });
});

/** A loader whose loads stay pending until the test settles them. */
function pendingLoader() {
  const pending: ((result: ForecastResult) => void)[] = [];
  const loader = vi.fn<ForecastLoader>(() => new Promise<ForecastResult>((resolve) => pending.push(resolve)));
  return { loader, pending };
}

const INNSBRUCK = { name: "Innsbruck", lat: 47.2627, lon: 11.3945, elevation: 574 };

/** Buttons for the causes of a load: another place, another chain, a reload. */
function Causes() {
  const { setLocation } = useLocation();
  const { setChain } = useChainSelection();
  const { reload } = useForecast();
  return (
    <>
      <button type="button" onClick={() => setLocation(INNSBRUCK)}>
        place
      </button>
      <button type="button" onClick={() => setChain(["icon_d2", "ecmwf_ifs025"])}>
        chain
      </button>
      <button type="button" onClick={reload}>
        reload
      </button>
    </>
  );
}

function renderForecast(loader: ForecastLoader, store: LoadingIndicatorStore) {
  const begin = vi.spyOn(store, "begin");
  render(
    <LocationProvider>
      <ChainProvider>
        <LoadingIndicatorProvider store={store}>
          <ForecastProvider loader={loader}>
            <Causes />
            <Display />
          </ForecastProvider>
        </LoadingIndicatorProvider>
      </ChainProvider>
    </LocationProvider>,
  );
  return begin;
}

describe("the forecast's loads sign on with their event (REQ-955)", () => {
  it("REQ-955: first load, another place, another chain and a reload", async () => {
    const store = createLoadingIndicator();
    const { loader, pending } = pendingLoader();
    const begin = renderForecast(loader, store);
    const events = () => begin.mock.calls.map(([event]) => event);
    // (1) The first load without a forecast, shown at once.
    expect(events()).toEqual(["first"]);
    expect(screen.getByTestId("display").textContent).toBe("first");
    await act(async () => pending[0]!(forecastFixture()));
    await flush();
    expect(screen.getByTestId("display").textContent).toBe("none");

    // (2) Another place.
    fireEvent.click(screen.getByRole("button", { name: "place" }));
    expect(events().at(-1)).toBe("place");
    expect(screen.getByTestId("display").textContent).toBe("none");
    await act(async () => pending.at(-1)!(forecastFixture({ name: "Innsbruck" })));
    await flush();

    // (3) Another chain.
    fireEvent.click(screen.getByRole("button", { name: "chain" }));
    expect(events().at(-1)).toBe("chain");
    await act(async () => pending.at(-1)!(forecastFixture({ name: "Innsbruck" })));
    await flush();

    // (1) A reload the user asked for, shown at once.
    fireEvent.click(screen.getByRole("button", { name: "reload" }));
    expect(events().at(-1)).toBe("first");
    expect(screen.getByTestId("display").textContent).toBe("first");
    await act(async () => pending.at(-1)!(forecastFixture({ name: "Innsbruck" })));
    await flush();
    expect(screen.getByTestId("display").textContent).toBe("none");
  });

  it("REQ-955: a load after an error is a first one again", async () => {
    const store = createLoadingIndicator();
    const failures: ((error: unknown) => void)[] = [];
    const loader = vi.fn<ForecastLoader>(() => new Promise<ForecastResult>((_resolve, reject) => failures.push(reject)));
    const begin = renderForecast(loader, store);
    await act(async () => failures[0]!(new Error("offline")));
    await flush();
    expect(screen.getByTestId("display").textContent).toBe("none");
    fireEvent.click(screen.getByRole("button", { name: "place" }));
    expect(begin.mock.calls.map(([event]) => event)).toEqual(["first", "first"]);
    expect(screen.getByTestId("display").textContent).toBe("first");
  });

  it("REQ-955: a ForecastProvider without a store around it brings its own", async () => {
    const { loader } = pendingLoader();
    render(
      <LocationProvider>
        <ChainProvider>
          <ForecastProvider loader={loader}>
            <Display />
          </ForecastProvider>
        </ChainProvider>
      </LocationProvider>,
    );
    expect(screen.getByTestId("display").textContent).toBe("first");
  });
});
