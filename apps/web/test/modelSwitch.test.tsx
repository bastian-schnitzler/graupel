// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Model switching (REQ-932, REQ-933, REQ-935) with the real data of `@graupel/model-data`: the setting, the time
 * categories, the candidates at a place, the chain with switched models, a place change and the switch dialog.
 */
import { createResolver, type WeatherModel } from "@graupel/download";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigProvider, DEFAULT_CONFIG, type Place } from "../src/config/index.ts";
import { NoticesProvider } from "../src/components/ErrorCards.tsx";
import { I18nProvider } from "../src/i18n/index.ts";
import { ModelChain, ModelSwitchDialog } from "../src/regions/ModelChain/index.ts";
import type { ModelData } from "../src/services/modelData.ts";
import {
  ChainProvider,
  DEFAULT_MODEL_SWITCH,
  LocationProvider,
  MODEL_SWITCH_STORAGE_KEY,
  applySwitchLinks,
  availableModels,
  catalogueHours,
  chainSlots,
  modelSwitchChoice,
  openSwitchDialog,
  readModelSwitch,
  resetModelChainView,
  setModelChainVisible,
  setModelSwitch,
  switchCandidates,
  switchesFit,
  timeCategory,
  useChainSelection,
  useLocation,
  useModelSwitch,
  withSwitch,
  type ChainSelection,
} from "../src/state/index.ts";
import { hasDataAt, isSwitchableModel } from "../src/state/modelSwitch.ts";

const MODEL_DATA_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../../model-data");
const read = (file: string) => readFileSync(resolve(MODEL_DATA_DIR, file), "utf8");
const DATA: ModelData = {
  catalogue: JSON.parse(read("model_catalogue.json")),
  registry: JSON.parse(read("quantities.json")),
  domains: JSON.parse(read("model_domains.json")),
  regions: JSON.parse(read("regions.geojson")),
};
const loadData = () => Promise.resolve(DATA);
const resolver = createResolver(DATA);
const available = availableModels(DATA.catalogue);

const INNSBRUCK: Place = { name: "Innsbruck", lat: 47.2692, lon: 11.4041 };
const MUENCHEN: Place = { name: "München", lat: 48.1374, lon: 11.5755 };
const TOKIO: Place = { name: "Tokio", lat: 35.6762, lon: 139.6503 };
const KAPSTADT: Place = { name: "Kapstadt", lat: -33.9249, lon: 18.4241 };
const DENVER: Place = { name: "Denver", lat: 39.7392, lon: -104.9903 };

const CLAEF = "geosphere_claef_austria";
const AROME = "meteofrance_arome_france";
const ICON_D2 = "icon_d2";
const ICON_EU = "icon_eu";
const ICON_GLOBAL = "icon_global";
const IFS = "ecmwf_ifs";

const ids = (models: readonly WeatherModel[]) => models.map((model) => model.id);

/** Candidates of every link of a place's auto chain, by position. */
function candidatesAt(place: Place): string[][] {
  const auto = resolver.resolve(place.lat, place.lon).main_model_chain;
  const links = applySwitchLinks(auto, [], available)!;
  return links.map((_, index) =>
    ids(switchCandidates(links, index, auto[index], available, resolver, place.lat, place.lon)) as string[],
  );
}

const probe: { selection: ChainSelection | null; location: ReturnType<typeof useLocation> | null; on: boolean } = {
  selection: null,
  location: null,
  on: false,
};
function Probe() {
  const selection = useChainSelection();
  const location = useLocation();
  const on = useModelSwitch();
  useEffect(() => {
    probe.selection = selection;
    probe.location = location;
    probe.on = on;
  });
  return null;
}

function renderChain({ place = INNSBRUCK, cards = false, language = "en" }: { place?: Place; cards?: boolean; language?: string } = {}) {
  if (cards) setModelChainVisible(true);
  return render(
    <ConfigProvider config={DEFAULT_CONFIG}>
      <I18nProvider browserLanguages={[language]}>
        <NoticesProvider>
          <LocationProvider initial={place}>
            <ChainProvider loadData={loadData}>
              {cards ? <ModelChain /> : null}
              <ModelSwitchDialog />
              <Probe />
            </ChainProvider>
          </LocationProvider>
        </NoticesProvider>
      </I18nProvider>
    </ConfigProvider>,
  );
}

const selection = () => probe.selection!;

async function ready() {
  await waitFor(() => expect(probe.selection?.status).toBe("ready"));
}

/** Switches the link now holding `current` to `model`. */
function choose(current: string, model: string) {
  const options = selection().switchOptions({ name: available[current]!.name, id: current });
  expect(options).not.toBeNull();
  act(() => options!.choose(model));
}

async function moveTo(place: Place) {
  act(() => probe.location!.setLocation(place));
  await waitFor(() => expect(probe.location!.place.name).toBe(place.name));
}

beforeEach(() => {
  window.localStorage.clear();
  modelSwitchChoice.reset();
  resetModelChainView();
  openSwitchDialog(null);
  probe.selection = null;
  probe.location = null;
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  modelSwitchChoice.reset();
  resetModelChainView();
  openSwitchDialog(null);
});

describe("setting „Model switching“ (REQ-932)", () => {
  it("is off by default and stores only on", () => {
    expect(DEFAULT_MODEL_SWITCH).toBe(false);
    expect(readModelSwitch()).toBe(false);
    setModelSwitch(true);
    expect(readModelSwitch()).toBe(true);
    expect(window.localStorage.getItem(MODEL_SWITCH_STORAGE_KEY)).toBe("true");
    setModelSwitch(false);
    expect(readModelSwitch()).toBe(false);
    expect(window.localStorage.getItem(MODEL_SWITCH_STORAGE_KEY)).toBeNull();
  });

  it("offers no switch while off", async () => {
    renderChain();
    await ready();
    expect(probe.on).toBe(false);
    expect(selection().switchOptions({ name: available[CLAEF]!.name, id: CLAEF })).toBeNull();
    act(() => selection().setSwitches([{ category: "short", rank: 0, model: AROME }]));
    expect(ids(selection().models)).toEqual([CLAEF, ICON_EU, IFS]);
  });
});

describe("time categories (REQ-933)", () => {
  it("short up to 72 h, medium up to 192 h, long beyond", () => {
    expect(timeCategory(48)).toBe("short");
    expect(timeCategory(72)).toBe("short");
    expect(timeCategory(78)).toBe("medium");
    expect(timeCategory(192)).toBe("medium");
    expect(timeCategory(240)).toBe("long");
    expect(timeCategory(catalogueHours(available[AROME]!))).toBe("short");
    expect(timeCategory(catalogueHours(available[ICON_EU]!))).toBe("medium");
    expect(timeCategory(catalogueHours(available[IFS]!))).toBe("long");
  });

  it("gives each link its category and its rank in the category", () => {
    // HRRR (48 h) > RRFS (84 h) > NBM > IFS since REQ-937.
    const usa = resolver.resolve(DENVER.lat, DENVER.lon).main_model_chain;
    expect(chainSlots(usa)).toEqual([
      { category: "short", rank: 0 },
      { category: "medium", rank: 0 },
      { category: "long", rank: 0 },
      { category: "long", rank: 1 },
    ]);
  });
});

describe("candidates at the place (REQ-933, DEC-203, DEC-206)", () => {
  it("Innsbruck: the auto model first, then the models of its category with data there", () => {
    const [short, medium, long] = candidatesAt(INNSBRUCK);
    expect(short![0]).toBe(CLAEF);
    expect(short).toEqual(
      expect.arrayContaining([ICON_D2, AROME, "meteoswiss_icon_ch1", CLAEF, "italia_meteo_arpae_icon_2i"]),
    );
    expect(medium![0]).toBe(ICON_EU);
    expect(medium).toContain(ICON_GLOBAL);
    expect(long![0]).toBe(IFS);
    expect(long).toEqual(expect.arrayContaining(["ecmwf_aifs025_single", "ncep_aigfs025", "ncep_gfs_global"]));
    for (const list of [short!, medium!, long!]) {
      for (const id of list) {
        expect(isSwitchableModel(id)).toBe(true);
        expect(id).not.toContain("seamless");
        expect(id).not.toBe("best_match");
      }
    }
  });

  it("lists other models by grid spacing, finest first", () => {
    const [short] = candidatesAt(INNSBRUCK);
    const spacing = short!.slice(1).map((id) => available[id]!.spatial_resolution_km ?? Infinity);
    expect(spacing).toEqual([...spacing].sort((a, b) => a - b));
  });

  it("Tokio: no short model has data there", () => {
    const short = Object.values(available).filter(
      (model) =>
        model.id &&
        isSwitchableModel(model.id) &&
        timeCategory(catalogueHours(model)) === "short" &&
        hasDataAt(resolver, model.id, TOKIO.lat, TOKIO.lon),
    );
    expect(short).toEqual([]);
  });

  it("Kapstadt: a medium link offers no ICON-EU", () => {
    const auto = resolver.resolve(KAPSTADT.lat, KAPSTADT.lon).main_model_chain;
    const links = applySwitchLinks(auto, [{ category: "medium", rank: 0, model: ICON_GLOBAL }], available)!;
    expect(ids(links.map((link) => link.model))).toEqual([ICON_GLOBAL, IFS]);
    const medium = ids(switchCandidates(links, 0, undefined, available, resolver, KAPSTADT.lat, KAPSTADT.lon));
    expect(medium).toContain(ICON_GLOBAL);
    expect(medium).not.toContain(ICON_EU);
  });

  it("USA: the NBM link offers only JMA GSM, the IFS link the other long global models", () => {
    // HRRR and RRFS lead the chain since REQ-937.
    const [hrrr, rrfs, nbm, ifs] = candidatesAt(DENVER);
    expect(hrrr![0]).toBe("ncep_hrrr_conus");
    expect(rrfs![0]).toBe("ncep_rrfs_conus");
    expect(nbm).toEqual(["ncep_nbm_conus", "jma_gsm"]);
    expect(ifs![0]).toBe(IFS);
    expect([...ifs!.slice(1)].sort()).toEqual(
      ["cmc_gem_gdps", "ecmwf_aifs025_single", "ecmwf_ifs025", "ncep_aigfs025", "ncep_gfs_global"].sort(),
    );
  });

  it("a choice of the auto model removes the slot's switch", () => {
    const slot = { category: "short" as const, rank: 0 };
    const switched = withSwitch([], slot, AROME, CLAEF);
    expect(switched).toEqual([{ ...slot, model: AROME }]);
    expect(withSwitch(switched, slot, CLAEF, CLAEF)).toEqual([]);
  });

  it("a switched model without data at the place does not fit", () => {
    const auto = resolver.resolve(TOKIO.lat, TOKIO.lon).main_model_chain;
    const links = applySwitchLinks(auto, [{ category: "short", rank: 0, model: AROME }], available)!;
    expect(ids(links.map((link) => link.model))).toEqual([AROME, "jma_msm", IFS]);
    expect(switchesFit(links, resolver, TOKIO.lat, TOKIO.lon)).toBe(false);
  });
});

describe("the chain with switched models (REQ-933)", () => {
  it("Innsbruck: C-LAEF → AROME gives AROME (51 h), ICON-EU, IFS; back to C-LAEF gives the auto chain", async () => {
    setModelSwitch(true);
    renderChain();
    await ready();
    expect(selection().mode).toBe("auto");
    const cloud = selection().cloudChain;
    expect(ids(selection().models)).toEqual([CLAEF, ICON_EU, IFS]);

    choose(CLAEF, AROME);
    expect(ids(selection().models)).toEqual([AROME, ICON_EU, IFS]);
    expect(selection().models[0]!.max_forecast_horizon_hours).toBe(51);
    expect(selection().mode).toBe("manual");
    expect(selection().chain).toEqual([AROME, ICON_EU, IFS]);
    expect(selection().cloudChain).toEqual(cloud);
    expect(selection().links.map((link) => link.switched)).toEqual([true, false, false]);

    const options = selection().switchOptions({ name: available[AROME]!.name, id: AROME })!;
    expect(options.auto?.id).toBe(CLAEF);
    expect(options.candidates[0]!.id).toBe(CLAEF);
    act(() => options.choose(CLAEF));
    expect(ids(selection().models)).toEqual([CLAEF, ICON_EU, IFS]);
    expect(selection().mode).toBe("auto");
    expect(selection().switches).toEqual([]);
  });

  it("a switch drops moved boundaries, and they go back to the switched chain", async () => {
    setModelSwitch(true);
    renderChain();
    await ready();
    const moved = selection().models.map((model, index) =>
      index === 0 ? { ...model, max_forecast_horizon_hours: 30 } : model,
    );
    act(() => selection().setChain(moved));
    expect(selection().models[0]!.max_forecast_horizon_hours).toBe(30);
    choose(CLAEF, AROME);
    expect(selection().models[0]!.max_forecast_horizon_hours).toBe(51);
    expect(ids(selection().baseModels)).toEqual([AROME, ICON_EU, IFS]);
  });

  it("switching the setting off takes the chain back to auto at once", async () => {
    setModelSwitch(true);
    renderChain();
    await ready();
    choose(CLAEF, AROME);
    act(() => setModelSwitch(false));
    await waitFor(() => expect(ids(selection().models)).toEqual([CLAEF, ICON_EU, IFS]));
    expect(selection().switches).toEqual([]);
    expect(selection().mode).toBe("auto");
    act(() => setModelSwitch(true));
    expect(ids(selection().models)).toEqual([CLAEF, ICON_EU, IFS]);
  });

  it("a reload starts again from the auto chain (DEC-205)", async () => {
    setModelSwitch(true);
    const first = renderChain();
    await ready();
    choose(CLAEF, AROME);
    first.unmount();
    probe.selection = null;
    renderChain();
    await ready();
    expect(ids(selection().models)).toEqual([CLAEF, ICON_EU, IFS]);
  });
});

describe("a place change keeps the switched models where they fit (REQ-935)", () => {
  it("Innsbruck short AROME → München keeps AROME", async () => {
    setModelSwitch(true);
    renderChain();
    await ready();
    choose(CLAEF, AROME);
    await moveTo(MUENCHEN);
    await waitFor(() => expect(ids(selection().models)).toEqual([AROME, ICON_EU, IFS]));
    expect(selection().switches).toEqual([{ category: "short", rank: 0, model: AROME }]);
  });

  it("Innsbruck medium ICON Global → Kapstadt keeps ICON Global, put in by its horizon", async () => {
    setModelSwitch(true);
    renderChain();
    await ready();
    choose(ICON_EU, ICON_GLOBAL);
    expect(ids(selection().models)).toEqual([CLAEF, ICON_GLOBAL, IFS]);
    await moveTo(KAPSTADT);
    await waitFor(() => expect(ids(selection().models)).toEqual([ICON_GLOBAL, IFS]));
  });

  it("Innsbruck short AROME → Tokio is the auto chain, and the switch is gone", async () => {
    setModelSwitch(true);
    renderChain();
    await ready();
    choose(CLAEF, AROME);
    await moveTo(TOKIO);
    await waitFor(() => expect(ids(selection().models)).toEqual(["jma_msm", IFS]));
    expect(selection().switches).toEqual([]);
    expect(selection().mode).toBe("auto");
    await moveTo(INNSBRUCK);
    await waitFor(() => expect(ids(selection().models)).toEqual([CLAEF, ICON_EU, IFS]));
  });

  it("two switches, one without data at the new place: both are dropped", async () => {
    setModelSwitch(true);
    renderChain();
    await ready();
    choose(CLAEF, AROME);
    choose(ICON_EU, ICON_GLOBAL);
    expect(ids(selection().models)).toEqual([AROME, ICON_GLOBAL, IFS]);
    await moveTo(TOKIO);
    await waitFor(() => expect(ids(selection().models)).toEqual(["jma_msm", IFS]));
    expect(selection().switches).toEqual([]);
  });

  it("a switched model that is the auto model at the new place stays chosen", async () => {
    setModelSwitch(true);
    renderChain();
    await ready();
    choose(CLAEF, ICON_D2);
    await moveTo(MUENCHEN);
    await waitFor(() => expect(ids(selection().models)).toEqual([ICON_D2, ICON_EU, IFS]));
    expect(selection().switches).toHaveLength(1);
    await moveTo(INNSBRUCK);
    await waitFor(() => expect(ids(selection().models)).toEqual([ICON_D2, ICON_EU, IFS]));
  });
});

describe("switch button and dialog (REQ-933)", () => {
  const card = (id: string, prefix = "") => screen.getByTestId(`${prefix}model-card-${id}`);
  const openInfo = (id: string, prefix = "") =>
    fireEvent.click(within(card(id, prefix)).getByRole("button", { name: /^Details for/ }));

  it("has no switch button with the setting off", async () => {
    renderChain({ cards: true });
    await ready();
    await waitFor(() => card(CLAEF));
    openInfo(CLAEF);
    expect(screen.getByTestId("model-info-popover")).toBeTruthy();
    expect(screen.queryByTestId("model-switch-button")).toBeNull();
  });

  it("switches a weather model from its info; the cloud chain has no switch button", async () => {
    setModelSwitch(true);
    renderChain({ cards: true });
    await ready();
    await waitFor(() => card(CLAEF));

    openInfo(ICON_D2, "cloud-");
    expect(screen.getByTestId("model-info-popover")).toBeTruthy();
    expect(screen.queryByTestId("model-switch-button")).toBeNull();
    openInfo(ICON_D2, "cloud-");

    openInfo(CLAEF);
    fireEvent.click(screen.getByTestId("model-switch-button"));
    expect(screen.queryByTestId("model-info-popover")).toBeNull();
    const dialog = screen.getByTestId("model-switch-dialog");
    const select = within(dialog).getByTestId("model-switch-select") as HTMLSelectElement;
    const options = [...select.options];
    expect(options[0]!.value).toBe(CLAEF);
    expect(options[0]!.textContent).toMatch(/\(default\)$/);
    expect(options.slice(1).some((option) => option.textContent?.includes("(default)"))).toBe(false);
    expect(options.map((option) => option.value)).toEqual(candidatesAt(INNSBRUCK)[0]);
    const arome = options.find((option) => option.value === AROME)!;
    expect(arome.textContent).toBe(`${available[AROME]!.name} (${available[AROME]!.provider}, 51 h)`);

    fireEvent.change(select, { target: { value: AROME } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    expect(screen.queryByTestId("model-switch-dialog")).toBeNull();
    expect(ids(selection().models)).toEqual([AROME, ICON_EU, IFS]);
  });

  it("Cancel leaves the chain as it is", async () => {
    setModelSwitch(true);
    renderChain({ cards: true });
    await ready();
    await waitFor(() => card(CLAEF));
    openInfo(CLAEF);
    fireEvent.click(screen.getByTestId("model-switch-button"));
    const dialog = screen.getByTestId("model-switch-dialog");
    fireEvent.change(within(dialog).getByTestId("model-switch-select"), { target: { value: AROME } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("model-switch-dialog")).toBeNull();
    expect(ids(selection().models)).toEqual([CLAEF, ICON_EU, IFS]);
  });

  it("names the auto model „(Standard)“ in German", async () => {
    setModelSwitch(true);
    renderChain({ cards: true, language: "de" });
    await ready();
    await waitFor(() => card(CLAEF));
    fireEvent.click(within(card(CLAEF)).getByRole("button", { name: /^Details zu/ }));
    fireEvent.click(screen.getByTestId("model-switch-button"));
    const select = screen.getByTestId("model-switch-select") as HTMLSelectElement;
    expect(select.options[0]!.textContent).toMatch(/\(Standard\)$/);
    expect(screen.getByRole("button", { name: "Übernehmen" })).toBeTruthy();
  });
});
