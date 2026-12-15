// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was
// not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
/**
 * Zigzag values of REQ-916: the apparent temperature in Brussels on the evening of 17.11.2026 with KNMI
 * HARMONIE, 9.2 / 7.1 / 8.3 / 9.6 / 5.8 °C from hour to hour, where the dashed line showed two spikes. 17 days as on
 * the website, so an hour is as narrow; on 17.11. dew point, relative humidity and wind gusts zigzag as well, so every kind of line path (curve, dashed pieces, spread, dotted line) has sharp bends. Fixed clock.
 */
import type { MeteogramInput } from "../../src/core/input";
import type { DataPoint } from "../../src/core/types";
import type { MeteogramRenderOptions } from "../../src/render/scene";

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const round1 = (value: number) => Math.round(value * 10) / 10;

export const ZIGZAG_START = Date.UTC(2026, 10, 16, 0);
/** 17 days, as the website showed them in the report: an hour is about 2.3 units wide. */
const HOURS = 17 * 24;

/** Hours (UTC) of 17.11.2026, 18 to 22 h in Brussels, with the reported values. */
export const ZIGZAG_FROM = Date.UTC(2026, 10, 17, 17);
export const ZIGZAG_APPARENT = [9.2, 7.1, 8.3, 9.6, 5.8];

const temperatureAt = (hour: number) => round1(9 + 3 * Math.sin(((hour - 9) / 24) * 2 * Math.PI));
/** On 17.11. −1, +1, −1, … from hour to hour (up and down), else 0. */
const flip = (hour: number) => (hour >= 24 && hour < 48 ? (hour % 2 === 0 ? -1 : 1) : 0);

function apparentAt(hour: number): number {
  const index = (ZIGZAG_START + hour * HOUR - ZIGZAG_FROM) / HOUR;
  if (index >= 0 && index < ZIGZAG_APPARENT.length) return ZIGZAG_APPARENT[index]!;
  // Elsewhere a little below the temperature, with a smaller zigzag on 17.11.
  return round1(temperatureAt(hour) - 2 + 0.5 * flip(hour));
}

const SPECS: { variable: string; unit: string; value: (hour: number) => number | null }[] = [
  { variable: "temperature", unit: "°C", value: temperatureAt },
  { variable: "apparent_temperature", unit: "°C", value: apparentAt },
  { variable: "dew_point", unit: "°C", value: (hour) => round1(temperatureAt(hour) - 3 + 0.6 * flip(hour)) },
  { variable: "relative_humidity", unit: "%", value: (hour) => Math.round(75 + 2 * flip(hour)) },
  { variable: "precipitation", unit: "mm", value: (hour) => (hour % 9 === 0 ? 0.8 : 0) },
  { variable: "snowfall", unit: "cm", value: () => 0 },
  { variable: "precipitation_probability", unit: "%", value: (hour) => (hour % 9 === 0 ? 70 : 20) },
  { variable: "wind_speed", unit: "km/h", value: (hour) => round1(18 + 4 * Math.sin(hour / 6)) },
  { variable: "wind_gusts", unit: "km/h", value: (hour) => round1(38 + 4 * Math.sin(hour / 6) + 2 * flip(hour)) },
  { variable: "wind_direction", unit: "°", value: (hour) => (220 + hour * 3) % 360 },
  { variable: "weather_code", unit: "wmo code", value: () => 3 },
];

const MODEL = "KNMI HARMONIE";

function series(): DataPoint[] {
  const points: DataPoint[] = [];
  for (let hour = 0; hour < HOURS; hour++) {
    for (const spec of SPECS) {
      points.push({
        timestamp: iso(ZIGZAG_START + hour * HOUR),
        variable: spec.variable,
        unit: spec.unit,
        value: spec.value(hour),
        model: MODEL,
      });
    }
  }
  return points;
}

export const zigzagInput: MeteogramInput = {
  location: { name: "Brussel", latitude: 50.85, longitude: 4.35, elevation: 60, timezone: "Europe/Brussels" },
  timezone: "Europe/Brussels",
  timeline: {
    start: iso(ZIGZAG_START),
    end: iso(ZIGZAG_START + HOURS * HOUR),
    now: iso(ZIGZAG_START + 12 * HOUR),
  },
  chain: [{ model: MODEL, id: "knmi_harmonie_arome_europe", shortName: "HARM", sliceEndHours: HOURS }],
  series: series(),
  generatedAt: iso(ZIGZAG_START + 12 * HOUR),
};

/** Fixed clock; dew point and relative humidity drawn. */
export const zigzagOptions: MeteogramRenderOptions = {
  now: ZIGZAG_START + 12 * HOUR,
  idPrefix: "zigzag",
  dewPoint: "on",
  relativeHumidity: "on",
};
