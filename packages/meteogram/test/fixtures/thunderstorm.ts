// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was
// not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
/**
 * Thunderstorms with both symbols of REQ-924 (rule of DEC-195): three days in UTC, five thunderstorm
 * hours, each in an eight-hour block whose precipitation and cloud cover decide its symbol. Fixed clock.
 */
import type { MeteogramInput } from "../../src/core/input";
import type { DataPoint } from "../../src/core/types";
import type { MeteogramRenderOptions } from "../../src/render/scene";

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const round1 = (value: number) => Math.round(value * 10) / 10;

export const STORM_START = Date.UTC(2026, 6, 14, 0);
const HOURS = 72;

interface Storm {
  hour: number;
  code: number;
  /** Eight-hour block around the storm with its weather. */
  block: [number, number];
  cloudCover: number;
  /** Precipitation (mm) in the storm hour; the other hours of the block stay dry. */
  precipitation: number;
  symbol: "bolt" | "cloud";
}

/** The storms with the symbol each must show, right at the limits of the rule. */
export const STORMS: Storm[] = [
  { hour: 13, code: 95, block: [8, 16], cloudCover: 20, precipitation: 0, symbol: "bolt" },
  { hour: 20, code: 96, block: [16, 24], cloudCover: 49, precipitation: 0, symbol: "bolt" },
  { hour: 34, code: 99, block: [32, 40], cloudCover: 50, precipitation: 0, symbol: "cloud" },
  { hour: 44, code: 95, block: [40, 48], cloudCover: 10, precipitation: 0.1, symbol: "cloud" },
  { hour: 60, code: 96, block: [56, 64], cloudCover: 0, precipitation: 0, symbol: "bolt" },
];

const stormBlockOf = (hour: number) => STORMS.find(({ block: [from, to] }) => hour >= from && hour < to);
const temperatureAt = (hour: number) => round1(18 + 6 * Math.sin(((hour - 9) / 24) * 2 * Math.PI));

const SPECS: { variable: string; unit: string; value: (hour: number) => number | null }[] = [
  { variable: "temperature", unit: "°C", value: temperatureAt },
  { variable: "apparent_temperature", unit: "°C", value: (hour) => round1(temperatureAt(hour) - 1) },
  {
    variable: "precipitation",
    unit: "mm",
    value: (hour) => {
      const storm = stormBlockOf(hour);
      // Some rain outside the storm blocks, so the precipitation area has bars.
      if (!storm) return hour % 5 === 0 ? 1.4 : 0;
      return hour === storm.hour ? storm.precipitation : 0;
    },
  },
  { variable: "snowfall", unit: "cm", value: () => 0 },
  { variable: "precipitation_probability", unit: "%", value: (hour) => (stormBlockOf(hour) ? 60 : 30) },
  { variable: "cloud_cover", unit: "%", value: (hour) => stormBlockOf(hour)?.cloudCover ?? 80 },
  { variable: "wind_speed", unit: "km/h", value: (hour) => round1(10 + 6 * Math.sin(hour / 5)) },
  { variable: "wind_gusts", unit: "km/h", value: (hour) => round1(25 + 10 * Math.sin(hour / 5)) },
  { variable: "wind_direction", unit: "°", value: (hour) => (180 + hour * 5) % 360 },
  { variable: "cape", unit: "J/kg", value: (hour) => (stormBlockOf(hour) ? 900 : 100) },
  { variable: "convective_inhibition", unit: "J/kg", value: () => 0 },
  {
    variable: "weather_code",
    unit: "wmo code",
    value: (hour) => STORMS.find((storm) => storm.hour === hour)?.code ?? 3,
  },
];

const MODEL = "ICON-D2";

function series(): DataPoint[] {
  const points: DataPoint[] = [];
  for (let hour = 0; hour < HOURS; hour++) {
    for (const spec of SPECS) {
      points.push({
        timestamp: iso(STORM_START + hour * HOUR),
        variable: spec.variable,
        unit: spec.unit,
        value: spec.value(hour),
        model: MODEL,
      });
    }
  }
  return points;
}

export const thunderstormInput: MeteogramInput = {
  location: { name: "Gewitterort", latitude: 48.1, longitude: 11.6, elevation: 520, timezone: "UTC" },
  timezone: "UTC",
  timeline: {
    start: iso(STORM_START),
    end: iso(STORM_START + HOURS * HOUR),
    now: iso(STORM_START + 6 * HOUR),
  },
  chain: [{ model: MODEL, id: "icon_d2", shortName: "D2", sliceEndHours: HOURS }],
  series: series(),
  generatedAt: iso(STORM_START + 6 * HOUR),
};

/** Fixed clock; the built-in default layout (power), which draws the thunderstorm icons. */
export const thunderstormOptions: MeteogramRenderOptions = {
  now: STORM_START + 6 * HOUR,
  idPrefix: "storm",
};
