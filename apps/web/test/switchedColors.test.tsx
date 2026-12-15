// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * REQ-934: switched models of the weather chain in three orange tones instead of the blue ones, only where the model
 * differs from the auto chain's model of its position; cards and model headers alike, the cloud chain never.
 */
import type { WeatherModel } from "@graupel/download";
import { contrastRatio } from "@graupel/meteogram";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigProvider, DEFAULT_CONFIG, type Place } from "../src/config/index.ts";
import { NoticesProvider } from "../src/components/ErrorCards.tsx";
import { I18nProvider } from "../src/i18n/index.ts";
import { ModelChain } from "../src/regions/ModelChain/index.ts";
import type { ModelData } from "../src/services/modelData.ts";
import {
  CHAIN_BASE_COLORS,
  ChainProvider,
  LocationProvider,
  SWITCHED_BASE_COLOR,
  TEXT_DARK,
  TEXT_LIGHT,
  chainShades,
  drawnModelHeaderColors,
  modelHeaderColors,
  modelSwitchChoice,
  resetModelChainView,
  setModelChainVisible,
  setModelSwitch,
  useChainSelection,
  useLocation,
  type ChainSelection,
} from "../src/state/index.ts";
import type { PageTheme } from "../src/state/pageTheme.ts";

const THEMES: PageTheme[] = ["light", "dark"];
/** The meteogram core's own header oranges (light, dark): the switched orange must differ from them. */
const CORE_ORANGE = ["#f59e0b", "#d97706"];

function hue(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h * 60;
}

const isOrange = (hex: string) => hue(hex) >= 10 && hue(hex) <= 35;
const isBlue = (hex: string) => hue(hex) >= 200 && hue(hex) <= 230;

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
});

describe("orange shades of switched models (REQ-934)", () => {
  it("the auto chain keeps its three blue shades", () => {
    for (const theme of THEMES) {
      expect(chainShades(3, "main", theme, undefined, [false, false, false])).toEqual(chainShades(3, "main", theme));
      expect(chainShades(3, "main", theme).every((shade) => isBlue(shade.color) && !shade.switched)).toBe(true);
    }
  });

  it("a switched first model: the first shade orange, the others blue", () => {
    for (const theme of THEMES) {
      const blue = chainShades(3, "main", theme);
      const shades = chainShades(3, "main", theme, undefined, [true, false, false]);
      expect(isOrange(shades[0]!.color)).toBe(true);
      expect(shades[0]!.switched).toBe(true);
      expect(shades.slice(1)).toEqual(blue.slice(1));
    }
  });

  it("all three switched: three orange shades that fade like the blue ones", () => {
    for (const theme of THEMES) {
      const shades = chainShades(3, "main", theme, undefined, [true, true, true]);
      expect(shades.every((shade) => isOrange(shade.color) && shade.switched)).toBe(true);
      expect(new Set(shades.map((shade) => shade.color)).size).toBe(3);
      // The same shares as the blue: each position keeps its tone, only the hue changes.
      const lum = (hex: string) => [1, 3, 5].reduce((sum, i) => sum + parseInt(hex.slice(i, i + 2), 16), 0);
      const order = (list: string[]) => list.map(lum).map((value, index, all) => (index ? Math.sign(value - all[index - 1]!) : 0));
      expect(order(shades.map((shade) => shade.color))).toEqual(order(chainShades(3, "main", theme).map((s) => s.color)));
    }
  });

  it("never colours the cloud chain orange", () => {
    for (const theme of THEMES) {
      expect(chainShades(3, "cloud", theme, undefined, [true, true, true])).toEqual(chainShades(3, "cloud", theme));
    }
  });

  it("keeps the text on every orange shade readable (WCAG AA) in both modes", () => {
    for (const theme of THEMES) {
      for (let count = 1; count <= 8; count++) {
        for (const shade of chainShades(count, "main", theme, undefined, Array(count).fill(true))) {
          expect(shade.text).toBe(theme === "dark" ? TEXT_LIGHT : TEXT_DARK);
          expect(contrastRatio(shade.color, shade.text)!).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("differs from the meteogram's own oranges", () => {
    expect(SWITCHED_BASE_COLOR).not.toBe(CHAIN_BASE_COLORS.main);
    for (const core of CORE_ORANGE) {
      expect(Math.abs(hue(SWITCHED_BASE_COLOR) - hue(core))).toBeGreaterThanOrEqual(10);
      for (const theme of THEMES) {
        for (const shade of chainShades(3, "main", theme, undefined, [true, true, true])) {
          expect(shade.color.toLowerCase()).not.toBe(core);
        }
      }
    }
  });
});

describe("model header colours of switched models (REQ-934)", () => {
  const chain: WeatherModel[] = [
    { id: "meteofrance_arome_france", name: "AROME France", max_forecast_horizon_hours: 51 },
    { id: "icon_eu", name: "ICON-EU", max_forecast_horizon_hours: 120 },
    { id: "ecmwf_ifs", name: "ECMWF IFS", max_forecast_horizon_hours: 360 },
  ];
  const switched = new Set(["meteofrance_arome_france"]);

  it("the switched model's header is orange, the others keep their blue", () => {
    for (const theme of THEMES) {
      const shades = chainShades(3, "main", theme, undefined, [true, false, false]);
      expect(modelHeaderColors(chain, theme, switched)).toEqual({
        meteofrance_arome_france: shades[0]!.color,
        icon_eu: shades[1]!.color,
        ecmwf_ifs: shades[2]!.color,
      });
    }
  });

  it("follows the drawn chain: orange once the switched chain is drawn, blue while the auto chain still stands", () => {
    for (const theme of THEMES) {
      const drawn = chain.map((model) => ({ model: model.name, id: model.id! }));
      const colors = drawnModelHeaderColors(drawn, chain, theme, switched);
      expect(isOrange(colors.meteofrance_arome_france!)).toBe(true);
      expect(colors["AROME France"]).toBe(colors.meteofrance_arome_france);
      expect(isBlue(colors.icon_eu!)).toBe(true);
      // The previous chart (auto chain with C-LAEF) while the switched chain loads: all blue.
      const auto = [{ model: "C-LAEF", id: "geosphere_claef_austria" }, ...drawn.slice(1)];
      const before = drawnModelHeaderColors(auto, chain, theme, switched);
      expect(Object.values(before).every(isBlue)).toBe(true);
    }
  });
});

describe("cards of the chain with switched models (REQ-934, REQ-935)", () => {
  const MODEL_DATA_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../../model-data");
  const read = (file: string) => readFileSync(resolve(MODEL_DATA_DIR, file), "utf8");
  const DATA: ModelData = {
    catalogue: JSON.parse(read("model_catalogue.json")),
    registry: JSON.parse(read("quantities.json")),
    domains: JSON.parse(read("model_domains.json")),
    regions: JSON.parse(read("regions.geojson")),
  };
  const INNSBRUCK: Place = { name: "Innsbruck", lat: 47.2692, lon: 11.4041 };
  const MUENCHEN: Place = { name: "München", lat: 48.1374, lon: 11.5755 };

  const probe: { selection: ChainSelection | null; location: ReturnType<typeof useLocation> | null } = {
    selection: null,
    location: null,
  };
  function Probe() {
    const selection = useChainSelection();
    const location = useLocation();
    useEffect(() => {
      probe.selection = selection;
      probe.location = location;
    });
    return null;
  }

  beforeEach(() => {
    window.localStorage.clear();
    modelSwitchChoice.reset();
    resetModelChainView();
    setModelChainVisible(true);
    setModelSwitch(true);
  });
  afterEach(() => {
    window.localStorage.clear();
    modelSwitchChoice.reset();
    resetModelChainView();
  });

  function renderChain(theme: PageTheme) {
    document.documentElement.dataset.theme = theme;
    render(
      <ConfigProvider config={DEFAULT_CONFIG}>
        <I18nProvider browserLanguages={["en"]}>
          <NoticesProvider>
            <LocationProvider initial={INNSBRUCK}>
              <ChainProvider loadData={() => Promise.resolve(DATA)}>
                <ModelChain />
                <Probe />
              </ChainProvider>
            </LocationProvider>
          </NoticesProvider>
        </I18nProvider>
      </ConfigProvider>,
    );
  }

  const choose = (current: string, model: string) => {
    const name = probe.selection!.available[current]!.name;
    act(() => probe.selection!.switchOptions({ name, id: current })!.choose(model));
  };
  const color = (id: string, prefix = "") => screen.getByTestId(`${prefix}model-card-${id}`).dataset.chainColor!;

  for (const theme of THEMES) {
    it(`a switched card is orange, the others and the cloud chain blue or slate; back to auto all blue (${theme})`, async () => {
      renderChain(theme);
      await waitFor(() => screen.getByTestId("model-card-geosphere_claef_austria"));
      const auto = chainShades(3, "main", theme);
      expect(color("geosphere_claef_austria")).toBe(auto[0]!.color);

      choose("geosphere_claef_austria", "meteofrance_arome_france");
      await waitFor(() => screen.getByTestId("model-card-meteofrance_arome_france"));
      expect(probe.selection!.switchedModels).toEqual(new Set(["meteofrance_arome_france"]));
      const switched = chainShades(3, "main", theme, undefined, [true, false, false]);
      expect(color("meteofrance_arome_france")).toBe(switched[0]!.color);
      expect(screen.getByTestId("model-card-meteofrance_arome_france").dataset.switched).toBe("true");
      expect(color("icon_eu")).toBe(auto[1]!.color);
      expect(color("ecmwf_ifs")).toBe(auto[2]!.color);
      expect(screen.getByTestId("model-card-icon_eu").dataset.switched).toBeUndefined();
      const clouds = chainShades(3, "cloud", theme);
      expect(color("icon_d2", "cloud-")).toBe(clouds[0]!.color);

      choose("meteofrance_arome_france", "geosphere_claef_austria");
      await waitFor(() => screen.getByTestId("model-card-geosphere_claef_austria"));
      expect(color("geosphere_claef_austria")).toBe(auto[0]!.color);
      expect(probe.selection!.switchedModels.size).toBe(0);
    });
  }

  it("a switched model that is the auto model at the new place is blue, and orange again at the next", async () => {
    renderChain("light");
    await waitFor(() => screen.getByTestId("model-card-geosphere_claef_austria"));
    choose("geosphere_claef_austria", "icon_d2");
    await waitFor(() => screen.getByTestId("model-card-icon_d2"));
    expect(isOrange(color("icon_d2"))).toBe(true);
    act(() => probe.location!.setLocation(MUENCHEN));
    await waitFor(() => expect(probe.location!.place.name).toBe("München"));
    await waitFor(() => expect(probe.selection!.switches).toHaveLength(1));
    expect(probe.selection!.switchedModels.size).toBe(0);
    expect(isBlue(color("icon_d2"))).toBe(true);
    act(() => probe.location!.setLocation(INNSBRUCK));
    await waitFor(() => expect(probe.location!.place.name).toBe("Innsbruck"));
    await waitFor(() => expect(isOrange(color("icon_d2"))).toBe(true));
  });
});
