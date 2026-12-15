// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * ICON-D2's model header split by ICON-D2-RUC (REQ-939): the first part, the hours whose values come from ICON-D2-RUC,
 * is called "RUC", the second "ICON-D2"; the first part is the wider one and carries the info button, which opens the
 * popover of ICON-D2 with both runs. Checked with the answers recorded for München on 2 December 2026
 * (packages/download/test/fixtures/icon-d2-ruc-2026-12-02.json) at the clock of that recording.
 */
import {
  createClient,
  downloadChain,
  normalizeTimestamp,
  toMeteogramInput,
  type ChainModelResult,
  type FetchLike,
  type ForecastResult,
  type OpenMeteoMeta,
} from "@graupel/download";
import { createMeteogramScene } from "@graupel/meteogram";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigProvider, DEFAULT_CONFIG } from "../src/config/index.ts";
import { I18nProvider } from "../src/i18n/index.ts";
import { MeteogramPanel } from "../src/regions/MeteogramPanel/index.ts";
import {
  headerParts,
  rapidPartName,
  splitRapidUpdateHeaders,
  withRapidUpdateHeaders,
} from "../src/regions/MeteogramPanel/rapidUpdateHeader.ts";
import { catalogue, registry, type ModelData } from "../src/services/modelData.ts";
import {
  ChainProvider,
  DaySelectionProvider,
  ForecastOverride,
  LocationProvider,
  resetModelChainView,
} from "../src/state/index.ts";

const HOUR_MS = 3_600_000;
const NOW = "2026-12-02T00:00:00Z";
const RUC_RUN = {
  run_init_time: "2026-12-01T23:00:00Z",
  valid_from: null,
  valid_until: "2026-12-03T03:00:00Z",
  run_length_hours: 27,
  model_name: "ICON-D2-RUC",
};
const D2_RUN = {
  run_init_time: "2026-12-01T21:00:00Z",
  valid_from: "2026-12-03T03:00:00Z",
  valid_until: null,
  run_length_hours: 48,
  model_name: "ICON-D2",
};
const ICON_D2: ChainModelResult = {
  model: "ICON-D2",
  id: "icon_d2",
  shortName: "D2",
  sliceEndHours: 46,
  configuredHours: 48,
  runSegments: [RUC_RUN, D2_RUN],
  supportedVariables: ["temperature_2m"],
};
const ICON_EU: ChainModelResult = { model: "ICON-EU", id: "icon_eu", sliceEndHours: 120, configuredHours: 120 };

describe("rapidPartName", () => {
  it("is the cycle's name without the model's", () => {
    expect(rapidPartName("ICON-D2-RUC", "ICON-D2")).toBe("RUC");
    expect(rapidPartName("ICON-D2-RUC", "ICON-EU")).toBe("ICON-D2-RUC");
    expect(rapidPartName("ICON-D2-", "ICON-D2")).toBe("ICON-D2-");
  });
});

describe("splitRapidUpdateHeaders (REQ-939)", () => {
  it("gives the ICON-D2-RUC hours a header part of their own, RUC, up to the end of their data", () => {
    const chain = splitRapidUpdateHeaders([ICON_D2, ICON_EU], NOW);
    expect(chain.map((entry) => [entry.model, entry.sliceEndHours])).toEqual([
      ["RUC", 27],
      ["ICON-D2", 46],
      ["ICON-EU", 120],
    ]);
    // The part keeps the model's id (header colour) and quantities, has its own short name and only the RUC run.
    expect(chain[0]).toEqual({
      model: "RUC",
      id: "icon_d2",
      shortName: "RUC",
      sliceEndHours: 27,
      configuredHours: 27,
      runSegments: [RUC_RUN],
      supportedVariables: ["temperature_2m"],
      partOf: "ICON-D2",
    });
    // ICON-D2 keeps all its runs (the tooltip names the run of every hour), ICON-EU stays as it is.
    expect(chain[1]).toBe(ICON_D2);
    expect(chain[2]).toBe(ICON_EU);
    expect(headerParts(chain)).toEqual(new Map([["RUC", "ICON-D2"]]));
  });

  it("leaves the chain alone without a run of another model first", () => {
    const plain = [{ ...ICON_D2, runSegments: [{ ...D2_RUN, valid_from: null, model_name: undefined }] }, ICON_EU];
    expect(splitRapidUpdateHeaders(plain, NOW)).toEqual(plain);
    // ICON-D2-RUC alone (its data reach the end of the series): one header, ICON-D2.
    const rucOnly = [{ ...ICON_D2, runSegments: [{ ...RUC_RUN, valid_until: null }] }];
    expect(splitRapidUpdateHeaders(rucOnly, NOW)).toEqual(rucOnly);
    // Older ICON-D2 runs without a model name: nothing to tell apart.
    const unnamed = [{ ...ICON_D2, runSegments: [{ ...RUC_RUN, model_name: null }, D2_RUN] }];
    expect(splitRapidUpdateHeaders(unnamed, NOW)).toEqual(unnamed);
    expect(splitRapidUpdateHeaders([], NOW)).toEqual([]);
  });

  it("leaves it alone where the RUC hours lie outside the model's slice", () => {
    // The slice ends before the RUC data do (a moved boundary): ICON-D2 shows RUC values only.
    const short = [{ ...ICON_D2, sliceEndHours: 20 }, ICON_EU];
    expect(splitRapidUpdateHeaders(short, NOW)).toEqual(short);
    // A model before ICON-D2 reaches past the RUC hours.
    const before = [{ ...ICON_EU, sliceEndHours: 30 }, { ...ICON_D2, sliceEndHours: 46 }];
    expect(splitRapidUpdateHeaders(before, NOW)).toEqual(before);
    // A model before ICON-D2 that ends earlier: the part starts where it ends.
    const earlier = splitRapidUpdateHeaders([{ ...ICON_EU, sliceEndHours: 5 }, ICON_D2], NOW);
    expect(earlier.map((entry) => entry.model)).toEqual(["ICON-EU", "RUC", "ICON-D2"]);
    // A chain model already called RUC keeps its name to itself.
    const taken = [{ ...ICON_EU, model: "RUC", sliceEndHours: 5 }, ICON_D2];
    expect(splitRapidUpdateHeaders(taken, NOW)).toEqual(taken);
  });

  it("returns the input itself when nothing is split", () => {
    const input = { chain: [ICON_EU], timeline: { now: NOW } };
    expect(withRapidUpdateHeaders(input)).toBe(input);
    expect(withRapidUpdateHeaders({ ...input, chain: [ICON_D2] }).chain.map((entry) => entry.model)).toEqual([
      "RUC",
      "ICON-D2",
    ]);
  });
});

// The recorded answers of München (REQ-930). Without the file, or while one of its answers failed (429), skipped.
interface Exchange {
  url: string;
  status: number;
  body: unknown;
}
const FIXTURE = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../packages/download/test/fixtures/icon-d2-ruc-2026-12-02.json",
);
const recording = existsSync(FIXTURE)
  ? (JSON.parse(readFileSync(FIXTURE, "utf8")) as { now: number; exchanges: Exchange[] })
  : null;
const complete = !!recording && recording.exchanges.every((exchange) => exchange.status === 200);
const MUNICH = { name: "München", latitude: 48.137, longitude: 11.576 };

function replay(exchanges: Exchange[]): FetchLike {
  return async (input) => {
    const exchange = exchanges.find((e) => e.url === String(input));
    if (!exchange) throw new Error(`not recorded: ${String(input)}`);
    return new Response(JSON.stringify(exchange.body), {
      status: exchange.status,
      headers: { "Content-Type": "application/json" },
    });
  };
}

const metaOf = (path: string) =>
  recording?.exchanges.find((e) => e.url === `https://api.open-meteo.com/data/${path}/static/meta.json`)
    ?.body as OpenMeteoMeta;

/** Boxes from the SVG's own coordinates (jsdom lays nothing out): header shapes and their labels, roughly. */
function layoutFromAttributes(this: Element): DOMRect {
  const number = (name: string) => Number(this.getAttribute(name));
  let left = 0;
  let top = 0;
  let width = 0;
  let height = 0;
  const testId = this.getAttribute("data-testid");
  if (testId === "model-header-shape") {
    [left, top, width, height] = [number("data-x"), number("data-y"), number("data-width"), number("data-height")];
  } else if (testId === "model-header-label") {
    width = (this.textContent ?? "").length * 8;
    [left, top, height] = [number("x") - width / 2, number("y") - 11, 13];
  }
  return { left, top, right: left + width, bottom: top + height, x: left, y: top, width, height } as DOMRect;
}

describe.skipIf(!complete)("München with ICON-D2-RUC: the header parts (REQ-939)", () => {
  const { now, exchanges } = recording ?? { now: 0, exchanges: [] };
  const rucEnd = (metaOf("dwd_icon_d2_ruc_native")?.data_end_time ?? 0) * 1000;

  async function download(): Promise<ForecastResult> {
    return downloadChain(
      createClient({ fetch: replay(exchanges), retryBackoffMs: 0, maxRetries: 0, cache: null }),
      {
        location: MUNICH,
        now,
        timezone: "UTC",
        cloudChain: [],
        chain: [{ name: "ICON-D2", id: "icon_d2", max_forecast_horizon_hours: 48 }],
        quantities: ["temperature"],
      },
      { catalogue, registry },
    );
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now });
    resetModelChainView();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.localStorage.clear();
    resetModelChainView();
  });

  it("are called RUC and ICON-D2, with the change at the hour after the RUC data end", async () => {
    const result = await download();
    const input = withRapidUpdateHeaders(toMeteogramInput(result));
    expect(input.chain.map((entry) => entry.model)).toEqual(["RUC", "ICON-D2"]);
    // The first ICON-D2 hour is the one after the last RUC value: the end of the RUC data.
    const start = normalizeTimestamp(input.timeline.now);
    expect(start + input.chain[0]!.sliceEndHours * HOUR_MS).toBe(rucEnd);
    expect(input.chain[0]!.sliceEndHours).toBe(27);
    // The forecast result stays as it was (chain cards, popover): one ICON-D2 with both runs.
    expect(result.chain.map((entry) => entry.model)).toEqual(["ICON-D2"]);
    expect(result.chain[0]!.runSegments!.map((run) => run.model_name)).toEqual(["ICON-D2-RUC", "ICON-D2"]);

    // The core draws the two parts there, RUC the wider one; the tooltip still finds the RUC run for ICON-D2's values.
    const scene = createMeteogramScene(input, { forceModelHeaders: true, now });
    const parts = scene.modelSegments.map((segment) => [segment.modelName, segment.label]);
    expect(parts).toEqual([
      ["RUC", "RUC"],
      ["ICON-D2", "ICON-D2"],
    ]);
    const [ruc, d2] = scene.modelSegments;
    expect(ruc!.endX).toBeCloseTo(scene.timeline!.timestampToX(rucEnd), 6);
    expect(d2!.startX).toBe(ruc!.endX);
    expect(ruc!.endX - ruc!.startX).toBeGreaterThan(d2!.endX - d2!.startX);
    expect(scene.modelSegments.every((segment) => segment.modelId === "icon_d2")).toBe(true);
  });

  it("in the chart: RUC first with the info button that opens the ICON-D2 popover with both runs", async () => {
    const result = await download();
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(layoutFromAttributes);
    const data = { catalogue, registry } as unknown as ModelData;
    const { container } = render(
      <ConfigProvider config={DEFAULT_CONFIG}>
        <I18nProvider languages={["en"]} fallbackLanguage="en" browserLanguages={[]}>
          <LocationProvider>
            <ChainProvider loadData={() => Promise.resolve(data)}>
              <ForecastOverride value={{ status: "ready", result, reload: () => {}, setPreview: () => {} }}>
                <DaySelectionProvider>
                  <MeteogramPanel />
                </DaySelectionProvider>
              </ForecastOverride>
            </ChainProvider>
          </LocationProvider>
        </I18nProvider>
      </ConfigProvider>,
    );
    const segments = () => [
      ...container.querySelectorAll('[data-region="meteogram"] svg [data-testid="model-label-segment"]'),
    ];
    await waitFor(() => expect(segments().length).toBe(2));
    expect(segments().map((segment) => segment.getAttribute("data-model"))).toEqual(["RUC", "ICON-D2"]);
    expect(
      segments().map((segment) => segment.querySelector('[data-testid="model-header-label"]')?.textContent),
    ).toEqual(["RUC", "ICON-D2"]);
    // Both parts in ICON-D2's colour.
    const fills = segments().map((segment) =>
      segment.querySelector('[data-testid="model-header-shape"]')?.getAttribute("fill"),
    );
    expect(fills[0]).toBe(fills[1]);

    // One info button, ICON-D2's, in the part RUC: right of its name, inside its header.
    const button = await screen.findByTestId("model-header-info-button");
    expect(screen.getAllByTestId("model-header-info-button")).toHaveLength(1);
    expect(button.getAttribute("aria-label")).toBe("Details for ICON-D2");
    const item = button.parentElement!;
    expect(item.getAttribute("data-model")).toBe("ICON-D2");
    const shape = segments()[0]!.querySelector('[data-testid="model-header-shape"]')!;
    const left = parseFloat(item.style.left);
    expect(left).toBeGreaterThan(Number(shape.getAttribute("data-x")));
    expect(left + parseFloat(item.style.width)).toBeLessThan(
      Number(shape.getAttribute("data-x")) + Number(shape.getAttribute("data-width")),
    );

    act(() => {
      fireEvent.click(button);
    });
    const popover = screen.getByTestId("model-info-popover");
    expect(within(popover).getByTestId("model-info-title").textContent).toContain("ICON-D2");
    const runs = [...within(popover).getByTestId("model-info-main-runs").querySelectorAll(".model-info__run")];
    expect(runs.map((run) => run.textContent)).toEqual([
      expect.stringContaining("ICON-D2-RUC, 27 h run"),
      expect.stringContaining("ICON-D2, 48 h run"),
    ]);
  });
});
