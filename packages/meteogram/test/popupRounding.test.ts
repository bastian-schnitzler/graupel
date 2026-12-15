// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was
// not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
// @vitest-environment jsdom
/** REQ-970: every number in the popup with at most one decimal, snow depth in cm. */
import { describe, expect, it } from "vitest";
import type { DataPoint } from "../src/core/types";
import { HOUR_MS } from "../src/core/timeline";
import { buildHoverInfo, hoverAtTime, type MeteogramHoverInfo } from "../src/interaction/hover";
import { formatSnowDepth, formatTooltipNumber, renderTooltipContent } from "../src/interaction/tooltip";
import { DEFAULT_TOOLTIP_GROUPS } from "../src/layouts/tooltip";
import { BUILTIN_QUANTITY_REGISTRY } from "../src/quantities/registry";
import { createMeteogramScene } from "../src/render/scene";
import { powerInput, powerOptions } from "./fixtures/meteogramFixtures";

const POWER_START = Date.UTC(2026, 9, 15, 0);
const scene = createMeteogramScene(powerInput, powerOptions);
const infoAt = (hour: number) => buildHoverInfo(scene, hoverAtTime(scene, POWER_START + hour * HOUR_MS), powerInput);

/** A data point of `quantity` with `value`, copied from an hour of the fixture. */
const point = (template: DataPoint, quantity: string, value: number): DataPoint => ({
  ...template,
  variable: quantity,
  value,
});

/** The hover info of a snowy hour with the given values, sums and extra registry rows. */
function hourWith(values: Record<string, number>, sums: Partial<MeteogramHoverInfo> = {}): MeteogramHoverInfo {
  const base = infoAt(47);
  const template = base.data!["temperature"]!;
  const data: Record<string, DataPoint> = { ...base.data! };
  for (const [quantity, value] of Object.entries(values)) data[quantity] = point(template, quantity, value);
  return {
    ...base,
    data,
    quantities: new Set([...base.quantities, ...Object.keys(values)]),
    tooltip: [...DEFAULT_TOOLTIP_GROUPS, { group: "other", rows: ["cloud_cover"], order: 6 }],
    ...sums,
  };
}

function render(info: MeteogramHoverInfo) {
  const container = document.createElement("div");
  expect(renderTooltipContent(container, info, { quantities: BUILTIN_QUANTITY_REGISTRY })).toBe(true);
  return container;
}

const rowValue = (container: Element, label: string) =>
  Array.from(container.querySelectorAll(".tooltip-row"))
    .find((row) => row.querySelector(".label")?.textContent === label)
    ?.querySelector(".val")?.textContent;

const byTestId = (container: Element, id: string) =>
  container.querySelector(`[data-testid="${id}"]`)?.querySelector(".val")?.textContent ??
  container.querySelector(`[data-testid="${id}"]`)?.textContent;

/** All numbers written in the popup's values. */
const valueTexts = (container: Element) =>
  Array.from(container.querySelectorAll(".tooltip-row .val")).map((value) => value.textContent ?? "");

describe("popup numbers (REQ-970)", () => {
  it("rounds snow as in Bastian's picture: snowfall 0.91 cm, snow depth 0.03 m, sum 4.55 cm", () => {
    const container = render(hourWith({ snowfall: 0.91, snow_depth: 0.03 }, { accumulatedSnowfall: 4.55 }));
    expect(byTestId(container, "snowfall-row")).toBe("0.9 cm");
    expect(byTestId(container, "snow-depth-row")).toBe("3 cm");
    expect(container.querySelector('[data-testid="accumulated-snowfall-val"]')!.textContent).toBe("4.6 cm");
  });

  it("shows every other value with at most one decimal, whole values without .0", () => {
    const container = render(
      hourWith(
        {
          temperature: 6.99,
          apparent_temperature: 4.4973,
          wind_speed: 12.13,
          wind_gusts: 33.1884,
          precipitation: 0.074,
          snowfall: 0.91,
          snow_depth: 1.234,
          cape: 1234.56,
          convective_inhibition: 12.34,
          cloud_cover: 3.456,
        },
        { accumulatedPrecip: 11.74, lpiValue: 2.345 },
      ),
    );
    expect(rowValue(container, "Temperature:")).toBe("7 °C");
    expect(rowValue(container, "Apparent Temp:")).toBe("4.5 °C");
    expect(rowValue(container, "Wind Speed:")).toBe("12.1 km/h");
    expect(rowValue(container, "Wind Gusts:")).toBe("33.2 km/h");
    expect(rowValue(container, "Precipitation:")).toBe("0.1 mm");
    expect(container.querySelector('[data-testid="accumulated-precip-val"]')!.textContent).toBe("11.7 mm");
    expect(byTestId(container, "snow-depth-row")).toBe("123.4 cm");
    expect(container.querySelector('[data-testid="tooltip-val-cape"]')!.textContent).toBe("1234.6 J/kg");
    expect(container.querySelector('[data-testid="tooltip-val-convective_inhibition"]')!.textContent).toBe(
      "-12.3 J/kg",
    );
    expect(byTestId(container, "tooltip-lpi")).toBe("2.3 J/kg");
    expect(rowValue(container, "Cloud cover:")).toBe("3.5 %");
  });

  it("rounds dew point and spread to one decimal, humidity and probability to whole numbers", () => {
    const info = hourWith({ temperature: 6.99, dew_point: 2.32, relative_humidity: 81.6, precipitation_probability: 37.4 });
    const container = render(info);
    expect(byTestId(container, "tooltip-row-dew_point")).toBe("2.3 °C");
    // 6.99 − 2.32 = 4.67
    expect(byTestId(container, "tooltip-row-dew_point_spread")).toBe("4.7 °C");
    expect(byTestId(container, "tooltip-row-relative_humidity")).toBe("82 %");
    expect(rowValue(container, "Precip. Prob:")).toBe("37 %");
  });

  it("writes no value with more than one decimal in any hour of the fixture", () => {
    let snowy = 0;
    for (let hour = 0; hour < scene.timestamps.length; hour += 1) {
      const info = buildHoverInfo(scene, hoverAtTime(scene, scene.timestamps[hour]!), powerInput);
      if (!info.data) continue;
      const container = document.createElement("div");
      renderTooltipContent(container, info, { quantities: scene.quantities });
      if (container.querySelector('[data-testid="snow-depth-row"]')) snowy += 1;
      for (const text of valueTexts(container)) expect(text, `hour ${hour}`).not.toMatch(/\d\.\d{2,}/);
    }
    expect(snowy).toBeGreaterThan(0);
  });

  it("formats single numbers and the snow depth", () => {
    expect(formatTooltipNumber(6.99)).toBe("7");
    expect(formatTooltipNumber(-0.04)).toBe("0");
    expect(formatTooltipNumber(12.16)).toBe("12.2");
    expect(formatTooltipNumber(-60)).toBe("-60");
    expect(formatSnowDepth(0.02, "m")).toBe("2 cm");
    expect(formatSnowDepth(0.0004, "m")).toBe("0 cm");
    expect(formatSnowDepth(12.34, "cm")).toBe("12.3 cm");
  });
});
