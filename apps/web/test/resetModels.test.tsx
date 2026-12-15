// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * "Reset models" (REQ-959, REQ-973): `reset` of the chain selection drops every switched model (REQ-933) and every moved
 * boundary (REQ-481) in one go, back to the auto chain; the star follows the chain (REQ-936). The phone's menu offers it
 * as a group of its own below privacy only while the user's own model choice stands, a tablet's menu never (its button
 * stands in the footer's row). With the real data of `@graupel/model-data` and a fixed clock.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigProvider, DEFAULT_CONFIG, type GraupelConfig, type Place } from "../src/config/index.ts";
import { NoticesProvider } from "../src/components/ErrorCards.tsx";
import { DialogsProvider } from "../src/dialogs/index.ts";
import { I18nProvider, LANGUAGES, MESSAGES } from "../src/i18n/index.ts";
import { PhoneMenu } from "../src/regions/Header/index.ts";
import { LocationPicker } from "../src/regions/LocationPicker/index.ts";
import type { ModelData } from "../src/services/modelData.ts";
import {
  COARSE_POINTER_QUERY,
  ChainProvider,
  LocationProvider,
  createAppModeStore,
  createInstallPromptStore,
  modelSwitchChoice,
  resetModelChainView,
  setModelSwitch,
  storeFavorites,
  useChainSelection,
  type AppModeWindow,
  type ChainSelection,
  type Favorite,
  type ModelSwitch,
} from "../src/state/index.ts";

/** Fixed time: Wednesday, 2 December 2026, 09:00 UTC. */
const FIXED_NOW = Date.UTC(2026, 11, 2, 9);

const MODEL_DATA_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../../model-data");
const read = (file: string) => readFileSync(resolve(MODEL_DATA_DIR, file), "utf8");
const DATA: ModelData = {
  catalogue: JSON.parse(read("model_catalogue.json")),
  registry: JSON.parse(read("quantities.json")),
  domains: JSON.parse(read("model_domains.json")),
  regions: JSON.parse(read("regions.geojson")),
};
const loadData = () => Promise.resolve(DATA);

const CLAEF = "geosphere_claef_austria";
const AROME = "meteofrance_arome_france";
const ICON_EU = "icon_eu";
const IFS = "ecmwf_ifs";
const AUTO_CHAIN = [CLAEF, ICON_EU, IFS];
const SHORT_AROME: ModelSwitch = { category: "short", rank: 0, model: AROME };

const INNSBRUCK: Place = { name: "Innsbruck", lat: 47.2692, lon: 11.4041, elevation: 574 };
const INNSBRUCK_AROME: Favorite = { ...INNSBRUCK, switches: [SHORT_AROME] };

const config: GraupelConfig = { ...DEFAULT_CONFIG, favorites: { enabled: true, presets: [] } };

const probe: { selection: ChainSelection | null } = { selection: null };
function Probe() {
  const selection = useChainSelection();
  useEffect(() => {
    probe.selection = selection;
  });
  return null;
}
const selection = () => probe.selection!;
const models = () => selection().models.map((model) => model.id);
const horizons = () => selection().models.map((model) => model.max_forecast_horizon_hours);

/** Lets the page be a desktop, a phone (coarse pointer, iPhone screen) or a tablet (coarse pointer, iPad screen). */
function device(kind: "desktop" | "phone" | "tablet") {
  const size = kind === "tablet" ? [834, 1194] : kind === "phone" ? [390, 844] : [1280, 800];
  vi.stubGlobal("screen", { width: size[0], height: size[1] });
  vi.stubGlobal("innerWidth", size[0]);
  vi.stubGlobal("innerHeight", size[1]);
  vi.stubGlobal(
    "matchMedia",
    (query: string) =>
      ({
        media: query,
        matches: kind !== "desktop" && query === COARSE_POINTER_QUERY,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList,
  );
}

/** The installed app: no installation entry in the menu. */
const installed = createAppModeStore({
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
  navigator: { standalone: true } as AppModeWindow["navigator"],
});

function renderPage() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ elevation: [574] }))),
  );
  return render(
    <ConfigProvider config={config}>
      <I18nProvider languages={["en"]} browserLanguages={["en"]}>
        <NoticesProvider>
          <DialogsProvider>
            <LocationProvider initial={INNSBRUCK}>
              <ChainProvider loadData={loadData}>
                <LocationPicker searchDelay={0} services={{ fetchElevation: async () => 574, geolocation: undefined }} />
                <PhoneMenu appMode={installed} installPrompt={createInstallPromptStore(new EventTarget() as Window)} />
                <Probe />
              </ChainProvider>
            </LocationProvider>
          </DialogsProvider>
        </NoticesProvider>
      </I18nProvider>
    </ConfigProvider>,
  );
}

async function ready() {
  await waitFor(() => expect(probe.selection?.status).toBe("ready"));
  await waitFor(() => expect(models()).toEqual(AUTO_CHAIN));
}

const star = () => document.querySelector<HTMLButtonElement>(".location__star")!;
const menuButton = () => screen.getByRole("button", { name: "Menu" });
const panel = () => screen.getByTestId("phone-menu-panel");
/** The panel's entries from the top: the buttons and the dividers. */
const entries = () => [...panel().children].map((child) => (child.tagName === "HR" ? "—" : child.textContent));
const RESET = "Reset models";

/** Moves the weather chain's first boundary 12 hours to the left, as dragging it does (REQ-481). */
function moveBoundary() {
  const base = selection().baseModels;
  act(() =>
    selection().setChain(
      base.map((model, index) =>
        index === 0 ? { ...model, max_forecast_horizon_hours: model.max_forecast_horizon_hours - 12 } : model,
      ),
    ),
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FIXED_NOW);
  window.localStorage.clear();
  modelSwitchChoice.reset();
  resetModelChainView();
  probe.selection = null;
  device("phone");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  modelSwitchChoice.reset();
  resetModelChainView();
});

describe("reset of the chain selection (REQ-959)", () => {
  it("drops the switched models and the moved boundaries in one go: auto mode, the auto chain and its cloud chain", async () => {
    setModelSwitch(true);
    renderPage();
    await ready();
    const auto = { models: models(), horizons: horizons(), cloud: selection().cloudChain };
    expect(selection().mode).toBe("auto");

    act(() => selection().setSwitches([SHORT_AROME]));
    moveBoundary();
    expect(selection().mode).toBe("manual");
    expect(models()).toEqual([AROME, ICON_EU, IFS]);
    expect(selection().switches).toEqual([SHORT_AROME]);

    act(() => selection().reset());
    expect(selection().mode).toBe("auto");
    expect(selection().switches).toEqual([]);
    expect(selection().switchedModels.size).toBe(0);
    expect(models()).toEqual(auto.models);
    expect(horizons()).toEqual(auto.horizons);
    expect(selection().cloudChain).toEqual(auto.cloud);
  });

  it("with model switching off only a moved boundary changes the chain; reset puts it back", async () => {
    setModelSwitch(false);
    renderPage();
    await ready();
    const auto = horizons();
    act(() => selection().setSwitches([SHORT_AROME]));
    expect(selection().mode).toBe("auto");
    moveBoundary();
    expect(selection().mode).toBe("manual");
    expect(horizons()).not.toEqual(auto);
    act(() => selection().reset());
    expect(selection().mode).toBe("auto");
    expect(horizons()).toEqual(auto);
  });

  it("the star of a favourite with the switch goes out; one with the auto chain lights up; the favourites stay", async () => {
    storeFavorites([INNSBRUCK_AROME]);
    setModelSwitch(true);
    renderPage();
    await ready();
    act(() => selection().setSwitches([SHORT_AROME]));
    expect(star().getAttribute("aria-pressed")).toBe("true");
    act(() => selection().reset());
    expect(star().getAttribute("aria-pressed")).toBe("false");
    cleanup();

    storeFavorites([INNSBRUCK, INNSBRUCK_AROME]);
    renderPage();
    await ready();
    act(() => selection().setSwitches([SHORT_AROME]));
    expect(star().getAttribute("aria-pressed")).toBe("true");
    expect(star().getAttribute("aria-label")).toBe("Remove Innsbruck from favourites");
    act(() => selection().reset());
    expect(models()).toEqual(AUTO_CHAIN);
    expect(star().getAttribute("aria-pressed")).toBe("true");
    expect(JSON.parse(window.localStorage.getItem("graupel.favorites")!)).toHaveLength(2);
  });
});

describe("the phone's menu (REQ-959)", () => {
  it("offers „Reset models“ only while the chain is the user's own, last, below privacy after a divider", async () => {
    setModelSwitch(true);
    renderPage();
    await ready();
    fireEvent.click(menuButton());
    expect(within(panel()).queryByRole("button", { name: RESET })).toBeNull();
    const before = entries();
    expect(before.at(-1)).toBe("Privacy");
    fireEvent.click(menuButton());

    act(() => selection().setSwitches([SHORT_AROME]));
    fireEvent.click(menuButton());
    expect(entries()).toEqual([...before, "—", RESET]);
    const button = within(panel()).getByRole("button", { name: RESET });
    expect(button.querySelector("svg.icon")).toBeTruthy();

    // A tap closes the menu and resets the models; the entry is gone.
    fireEvent.click(button);
    expect(panel().hidden).toBe(true);
    expect(selection().mode).toBe("auto");
    expect(selection().switches).toEqual([]);
    fireEvent.click(menuButton());
    expect(entries()).toEqual(before);
  });

  it("offers it for a moved boundary as well, with model switching off", async () => {
    setModelSwitch(false);
    renderPage();
    await ready();
    moveBoundary();
    fireEvent.click(menuButton());
    expect(entries().slice(-2)).toEqual(["—", RESET]);
    fireEvent.click(within(panel()).getByRole("button", { name: RESET }));
    expect(panel().hidden).toBe(true);
    expect(selection().mode).toBe("auto");
  });

  it("a tablet's menu has no such entry: its button stands in the footer's row (REQ-973)", async () => {
    device("tablet");
    setModelSwitch(true);
    renderPage();
    await ready();
    act(() => selection().setSwitches([SHORT_AROME]));
    moveBoundary();
    expect(selection().mode).toBe("manual");
    fireEvent.click(menuButton());
    expect(within(panel()).queryByRole("button", { name: RESET })).toBeNull();
    expect(entries().at(-1)).toBe("Privacy");
  });

  it("names it in every language", () => {
    expect(LANGUAGES).toHaveLength(8);
    const texts = LANGUAGES.map((language) => (MESSAGES[language] as Record<string, string>)["modelChain.reset"]);
    expect(texts.every((text) => typeof text === "string" && text.length > 0)).toBe(true);
    expect((MESSAGES.de as Record<string, string>)["modelChain.reset"]).toBe("Modelle zurücksetzen");
    expect((MESSAGES.en as Record<string, string>)["modelChain.reset"]).toBe("Reset models");
    expect(new Set(texts).size).toBe(texts.length);
  });
});
