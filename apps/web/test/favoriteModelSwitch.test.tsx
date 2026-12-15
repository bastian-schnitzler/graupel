// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Favourites keep the switched models (REQ-936): storing and reading with switches (old favourites are the auto
 * chain), the star for the same and for other switches and with model switching off, the list with one entry per place
 * while model switching is off, the models a favourite opens with, the labels of DEC-204 and export and import with
 * entries merged by place and switches (REQ-817). With the real data of `@graupel/model-data` and a fixed clock.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigProvider, DEFAULT_CONFIG, type GraupelConfig, type Place } from "../src/config/index.ts";
import { NoticesProvider } from "../src/components/ErrorCards.tsx";
import { DialogsProvider } from "../src/dialogs/index.ts";
import { I18nProvider, LANGUAGES, MESSAGES, createTranslate } from "../src/i18n/index.ts";
import { Header } from "../src/regions/Header/index.ts";
import { FavoritesSplitButton } from "../src/regions/LocationPicker/FavoritesSplitButton.tsx";
import { LocationPicker } from "../src/regions/LocationPicker/index.ts";
import type { ModelData } from "../src/services/modelData.ts";
import {
  COARSE_POINTER_QUERY,
  ChainProvider,
  FAVORITES_STORAGE_KEY,
  LocationProvider,
  hasFavorite,
  mergeFavorites,
  modelSwitchChoice,
  parseSettingsFile,
  parseSwitches,
  readStoredFavorites,
  resetModelChainView,
  sameFavorite,
  sameSwitches,
  serializeSettingsFile,
  setModelSwitch,
  shownFavorites,
  storeFavorites,
  toFavorite,
  toggleFavorite,
  useChainSelection,
  useFavorites,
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
const ICON_GLOBAL = "icon_global";
const IFS = "ecmwf_ifs";

const SHORT_AROME: ModelSwitch = { category: "short", rank: 0, model: AROME };
const MEDIUM_GLOBAL: ModelSwitch = { category: "medium", rank: 0, model: ICON_GLOBAL };

const INNSBRUCK: Place = { name: "Innsbruck", lat: 47.2692, lon: 11.4041, elevation: 574 };
const INNSBRUCK_AROME: Favorite = { ...INNSBRUCK, switches: [SHORT_AROME] };
const MATTERHORN: Place = { name: "Matterhorn", lat: 45.9763, lon: 7.6586, elevation: 4478 };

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

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FIXED_NOW);
  window.localStorage.clear();
  modelSwitchChoice.reset();
  resetModelChainView();
  probe.selection = null;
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

describe("storing and reading favourites with switches (REQ-936)", () => {
  it("keeps valid switches in chain order and leaves out none", () => {
    const favorite = toFavorite({ ...INNSBRUCK, switches: [MEDIUM_GLOBAL, SHORT_AROME] } as Place);
    expect(favorite).toEqual({ ...INNSBRUCK, switches: [SHORT_AROME, MEDIUM_GLOBAL] });
    expect(toFavorite({ ...INNSBRUCK, switches: [] } as Place)).toEqual(INNSBRUCK);
    expect(parseSwitches(undefined)).toEqual([]);
    expect(parseSwitches([{ ...SHORT_AROME, extra: 1 }])).toEqual([SHORT_AROME]);
  });

  it("refuses switches that are not a list of slots with a model", () => {
    for (const bad of [
      "AROME",
      [{ category: "short", rank: 0 }],
      [{ category: "tiny", rank: 0, model: AROME }],
      [{ category: "short", rank: -1, model: AROME }],
      [{ category: "short", rank: 0.5, model: AROME }],
      [SHORT_AROME, { ...SHORT_AROME, model: "icon_d2" }],
    ]) {
      expect(parseSwitches(bad)).toBeNull();
    }
    // A favourite with broken switches opens with the auto chain.
    expect(toFavorite({ ...INNSBRUCK, switches: "AROME" } as unknown as Place)).toEqual(INNSBRUCK);
  });

  it("stores the switches and reads favourites stored before them as the auto chain", () => {
    storeFavorites([INNSBRUCK, INNSBRUCK_AROME]);
    expect(readStoredFavorites()).toEqual([INNSBRUCK, INNSBRUCK_AROME]);
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify([MATTERHORN, { ...INNSBRUCK, switches: 3 }]));
    const old = readStoredFavorites()!;
    // Stored before REQ-952 as well: their elevations only stand in until the elevation API answers.
    const standIn = ({ elevation, ...place }: Place) => ({ ...place, fallbackElevation: elevation });
    expect(old).toEqual([standIn(MATTERHORN), standIn(INNSBRUCK)]);
    expect(old.every((favorite) => favorite.switches === undefined)).toBe(true);
  });

  it("an entry is the same with the same place and the same switches in any order", () => {
    expect(sameSwitches([SHORT_AROME, MEDIUM_GLOBAL], [MEDIUM_GLOBAL, SHORT_AROME])).toBe(true);
    expect(sameSwitches(undefined, [])).toBe(true);
    expect(sameSwitches([SHORT_AROME], [])).toBe(false);
    expect(sameFavorite(INNSBRUCK, { ...INNSBRUCK, lat: INNSBRUCK.lat + 0.00001 })).toBe(true);
    expect(sameFavorite(INNSBRUCK, INNSBRUCK_AROME)).toBe(false);
  });
});

describe("the star (REQ-936)", () => {
  const list: Favorite[] = [INNSBRUCK];

  it("is lit for the same place with the same switches, out for other switches", () => {
    expect(hasFavorite(list, INNSBRUCK, [])).toBe(true);
    expect(hasFavorite(list, INNSBRUCK, [SHORT_AROME])).toBe(false);
    expect(hasFavorite([INNSBRUCK_AROME], INNSBRUCK, [SHORT_AROME])).toBe(true);
    expect(hasFavorite([INNSBRUCK_AROME], INNSBRUCK, [])).toBe(false);
  });

  it("with model switching off is lit as soon as the place has any entry", () => {
    expect(hasFavorite([INNSBRUCK_AROME], INNSBRUCK, null)).toBe(true);
    expect(hasFavorite([INNSBRUCK_AROME], INNSBRUCK)).toBe(true);
    expect(hasFavorite([INNSBRUCK_AROME], MATTERHORN, null)).toBe(false);
  });

  it("a press with other switches adds another entry; a press on the lit star removes only the matching one", () => {
    const two = toggleFavorite(list, INNSBRUCK, [SHORT_AROME]);
    expect(two).toEqual([INNSBRUCK, INNSBRUCK_AROME]);
    expect(toggleFavorite(two, INNSBRUCK, [SHORT_AROME])).toEqual([INNSBRUCK]);
    expect(toggleFavorite(two, INNSBRUCK, [])).toEqual([INNSBRUCK_AROME]);
  });

  it("with model switching off a press removes every entry of the place, or adds one with the auto chain", () => {
    const two = [MATTERHORN, INNSBRUCK, INNSBRUCK_AROME];
    expect(toggleFavorite(two, INNSBRUCK, null)).toEqual([MATTERHORN]);
    expect(toggleFavorite([MATTERHORN], INNSBRUCK, null)).toEqual([MATTERHORN, INNSBRUCK]);
  });

  it("a further entry of a renamed map point takes its name; renaming changes only that entry (REQ-489)", () => {
    const point: Place = { name: "", lat: 47.1718, lon: 12.6806 };
    storeFavorites([{ ...point, name: "Hausberg", mapPoint: true }]);
    const { result } = renderHook(() => useFavorites([]));
    act(() => result.current.toggle(point, [SHORT_AROME]));
    expect(result.current.favorites).toEqual([
      { ...point, name: "Hausberg", mapPoint: true },
      { ...point, name: "Hausberg", mapPoint: true, switches: [SHORT_AROME] },
    ]);
    act(() => result.current.rename(result.current.favorites[1]!, "Hausberg AROME"));
    expect(result.current.favorites.map((favorite) => favorite.name)).toEqual(["Hausberg", "Hausberg AROME"]);
    expect(readStoredFavorites()!.map((favorite) => favorite.name)).toEqual(["Hausberg", "Hausberg AROME"]);
  });
});

describe("the list with model switching off (REQ-936)", () => {
  it("shows one entry per place, the first in the list's order; on, every entry", () => {
    const list = [INNSBRUCK_AROME, MATTERHORN, INNSBRUCK];
    expect(shownFavorites(list, false)).toEqual([INNSBRUCK_AROME, MATTERHORN]);
    expect(shownFavorites(list, true)).toEqual(list);
  });
});

describe("export and import (REQ-936, REQ-469, REQ-817)", () => {
  const file = (body: unknown) => JSON.stringify({ format: "graupel-settings", version: 1, ...(body as object) });

  it("carries the switches in the file", () => {
    const text = serializeSettingsFile({ settings: {}, favorites: [INNSBRUCK, INNSBRUCK_AROME] });
    expect(JSON.parse(text).favorites).toEqual([INNSBRUCK, INNSBRUCK_AROME]);
    expect(parseSettingsFile(text)).toEqual({ ok: true, value: { settings: {}, favorites: [INNSBRUCK, INNSBRUCK_AROME] } });
  });

  it("keeps an entry listed twice once, the same place with other switches twice; refuses broken switches", () => {
    const again = { ...INNSBRUCK_AROME, name: "Innsbruck Stadt" };
    expect(parseSettingsFile(file({ favorites: [INNSBRUCK, INNSBRUCK_AROME, again] }))).toEqual({
      ok: true,
      value: { settings: {}, favorites: [INNSBRUCK, INNSBRUCK_AROME] },
    });
    expect(parseSettingsFile(file({ favorites: [{ ...INNSBRUCK, switches: [{ category: "short" }] }] }))).toEqual({
      ok: false,
      error: "content",
    });
  });

  it("merges by place and switches: other switches are added, the same entry is not", () => {
    expect(mergeFavorites([INNSBRUCK], [INNSBRUCK_AROME, { ...INNSBRUCK, name: "Ibk" }, MATTERHORN])).toEqual([
      INNSBRUCK,
      INNSBRUCK_AROME,
      MATTERHORN,
    ]);
    expect(mergeFavorites([INNSBRUCK_AROME], [{ ...INNSBRUCK_AROME, name: "Ibk" }])).toEqual([INNSBRUCK_AROME]);
  });

  it("an import in the settings popup adds the entry with other switches to the list", async () => {
    storeFavorites([INNSBRUCK]);
    setModelSwitch(true);
    renderPicker({ header: true });
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const popup = screen.getByRole("dialog");
    await act(async () => {
      fireEvent.change(within(popup).getByTestId("settings-import-file"), {
        target: { files: [new File([file({ favorites: [INNSBRUCK, INNSBRUCK_AROME] })], "settings.json")] },
      });
    });
    await waitFor(() => expect(readStoredFavorites()).toEqual([INNSBRUCK, INNSBRUCK_AROME]));
  });
});

function renderPicker({ header = false }: { header?: boolean } = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ elevation: [574] }))),
  );
  return render(
    <ConfigProvider config={config}>
      <I18nProvider languages={config.languages} browserLanguages={["en"]}>
        <NoticesProvider>
          <DialogsProvider>
            <LocationProvider initial={INNSBRUCK}>
              <ChainProvider loadData={loadData}>
                {header ? <Header /> : null}
                <LocationPicker searchDelay={0} services={{ fetchElevation: async () => 574, geolocation: undefined }} />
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
}

const star = () => document.querySelector<HTMLButtonElement>(".location__star")!;
const openMenu = () => {
  const arrow = screen.getByRole("button", { name: "Show favourites" });
  if (arrow.getAttribute("aria-expanded") !== "true") fireEvent.click(arrow);
  return screen.getByRole("menu");
};
const entries = () =>
  within(openMenu())
    .getAllByRole("menuitem")
    .map((item) => item.textContent);
const choose = (index: number) => fireEvent.click(within(openMenu()).getAllByRole("menuitem")[index]!);

describe("the location picker with switched models (REQ-936)", () => {
  it("saves Innsbruck auto and with AROME, opens each with its models; off one entry with auto; on again both", async () => {
    storeFavorites([]);
    setModelSwitch(true);
    renderPicker();
    await ready();
    expect(models()).toEqual([CLAEF, ICON_EU, IFS]);

    // Innsbruck as a favourite with the auto chain.
    expect(star().getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(star());
    expect(star().getAttribute("aria-pressed")).toBe("true");
    expect(star().getAttribute("aria-label")).toBe("Remove Innsbruck from favourites");
    expect(readStoredFavorites()).toEqual([INNSBRUCK]);

    // Short switched to AROME: the star goes out; a press adds a second entry, the first stays.
    act(() => selection().setSwitches([SHORT_AROME]));
    expect(models()).toEqual([AROME, ICON_EU, IFS]);
    expect(star().getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(star());
    expect(star().getAttribute("aria-pressed")).toBe("true");
    expect(readStoredFavorites()).toEqual([INNSBRUCK, INNSBRUCK_AROME]);

    // DEC-204 on the desktop: the name, then in orange the short name of the switched model only.
    expect(entries()).toEqual(["Innsbruck", "Innsbruck AROME FR"]);
    expect(within(openMenu()).getByTestId("favorite-switched-models").textContent).toBe("AROME FR");
    expect(within(openMenu()).getAllByRole("menuitem")[1]!.getAttribute("aria-current")).toBe("true");
    expect(within(openMenu()).getAllByRole("menuitem")[0]!.getAttribute("aria-current")).toBeNull();

    // The first entry opens with the auto chain, the second with AROME.
    choose(0);
    await waitFor(() => expect(models()).toEqual([CLAEF, ICON_EU, IFS]));
    expect(selection().switches).toEqual([]);
    choose(1);
    await waitFor(() => expect(models()).toEqual([AROME, ICON_EU, IFS]));
    expect(selection().switches).toEqual([SHORT_AROME]);

    // Model switching off: the auto chain, one entry for Innsbruck, the star lit; the entry opens with auto.
    act(() => setModelSwitch(false));
    await waitFor(() => expect(models()).toEqual([CLAEF, ICON_EU, IFS]));
    expect(entries()).toEqual(["Innsbruck"]);
    expect(star().getAttribute("aria-pressed")).toBe("true");
    choose(0);
    await waitFor(() => expect(models()).toEqual([CLAEF, ICON_EU, IFS]));
    expect(readStoredFavorites()).toEqual([INNSBRUCK, INNSBRUCK_AROME]);

    // On again: both entries.
    act(() => setModelSwitch(true));
    expect(entries()).toEqual(["Innsbruck", "Innsbruck AROME FR"]);
  });

  it("a choice from the list goes before keeping the switches at a new place (REQ-935)", async () => {
    storeFavorites([INNSBRUCK]);
    setModelSwitch(true);
    renderPicker();
    await ready();
    act(() => selection().setSwitches([SHORT_AROME]));
    expect(models()).toEqual([AROME, ICON_EU, IFS]);
    choose(0);
    await waitFor(() => expect(models()).toEqual([CLAEF, ICON_EU, IFS]));
    expect(selection().switches).toEqual([]);
  });

  it("a stored model without data at the place opens with the auto chain", async () => {
    storeFavorites([{ ...INNSBRUCK, switches: [{ category: "short", rank: 0, model: "jma_msm" }] }]);
    setModelSwitch(true);
    renderPicker();
    await ready();
    choose(0);
    await waitFor(() => expect(models()).toEqual([CLAEF, ICON_EU, IFS]));
    expect(selection().switches).toEqual([]);
  });

  it("the lit star removes only the matching entry; with model switching off every entry of the place", async () => {
    storeFavorites([INNSBRUCK, INNSBRUCK_AROME]);
    setModelSwitch(true);
    renderPicker();
    await ready();
    act(() => selection().setSwitches([SHORT_AROME]));
    expect(star().getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(star());
    expect(readStoredFavorites()).toEqual([INNSBRUCK]);
    fireEvent.click(star());
    expect(readStoredFavorites()).toEqual([INNSBRUCK, INNSBRUCK_AROME]);

    act(() => setModelSwitch(false));
    await waitFor(() => expect(star().getAttribute("aria-pressed")).toBe("true"));
    fireEvent.click(star());
    expect(readStoredFavorites()).toEqual([]);
    expect(star().getAttribute("aria-pressed")).toBe("false");
  });
});

describe("labels of several entries of a place (DEC-204)", () => {
  /** Lets the page be a desktop, a phone (coarse pointer, iPhone screen) or a tablet (coarse pointer, iPad screen). */
  function device(kind: "desktop" | "phone" | "tablet") {
    vi.stubGlobal("screen", kind === "tablet" ? { width: 834, height: 1194 } : kind === "phone" ? { width: 390, height: 844 } : { width: 1280, height: 800 });
    vi.stubGlobal("innerWidth", kind === "tablet" ? 834 : kind === "phone" ? 390 : 1280);
    vi.stubGlobal("innerHeight", kind === "tablet" ? 1194 : kind === "phone" ? 844 : 800);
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

  function renderList() {
    render(
      <I18nProvider browserLanguages={["en"]}>
        <FavoritesSplitButton
          place={INNSBRUCK}
          favorites={[INNSBRUCK, INNSBRUCK_AROME]}
          isFavorite
          onToggle={() => undefined}
          onSelect={() => undefined}
          onRename={() => undefined}
          labelOf={(favorite) => favorite.name}
          switchedModelsOf={(favorite) => (favorite.switches ?? []).map(() => "AROME FR")}
        />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show favourites" }));
    return screen.getByRole("menu");
  }

  for (const kind of ["desktop", "tablet"] as const) {
    it(`${kind}: „Innsbruck“ and „Innsbruck“ with „AROME FR“ in orange`, () => {
      device(kind);
      const menu = renderList();
      const items = within(menu).getAllByRole("menuitem");
      expect(items.map((item) => item.textContent)).toEqual(["Innsbruck", "Innsbruck AROME FR"]);
      expect(within(items[1]!).getByTestId("favorite-switched-models").className).toBe("split-button__switched");
      expect(within(menu).queryByTestId("favorite-switched-dot")).toBeNull();
    });
  }

  it("phone: both as „Innsbruck“, the switched one with an orange dot that names its models", () => {
    device("phone");
    const menu = renderList();
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent?.trim())).toEqual(["Innsbruck", "Innsbruck"]);
    expect(within(items[0]!).queryByTestId("favorite-switched-dot")).toBeNull();
    const dot = within(items[1]!).getByRole("img", { name: "Switched models: AROME FR" });
    expect(dot.className).toBe("split-button__switched-dot");
    expect(within(menu).queryByTestId("favorite-switched-models")).toBeNull();
  });

  it("names the switched models in all languages", () => {
    expect(LANGUAGES).toHaveLength(8);
    for (const language of LANGUAGES) {
      expect((MESSAGES[language] as Record<string, string>)["location.favorites.switched"]).toContain("{models}");
      expect(createTranslate(language)("location.favorites.switched", { models: "AROME FR" })).toContain("AROME FR");
    }
  });
});
