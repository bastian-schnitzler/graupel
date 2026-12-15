// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was
// not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
import type { DataPoint } from './types';
import { normalizeTimestamp } from "./timeline";
export interface IconSlot { id: string; start: number; end: number; center: number }
/**
 * Symbol of a thunderstorm slot (REQ-924): `bolt` a large bolt alone (thunderstorm without clouds),
 * `cloud` a bolt with a cloud (with clouds and/or precipitation).
 */
export type ThunderstormSymbol = "bolt" | "cloud";
/** A slot with a thunderstorm: its most severe code (95, 96, 99) and its symbol. */
export interface ThunderstormSlot extends IconSlot { code: number; symbol: ThunderstormSymbol }
/** Weather codes of a thunderstorm (95 thunderstorm, 96 and 99 with hail). */
export const THUNDERSTORM_CODES: readonly number[] = [95, 96, 99];
/** Cloud cover (%) from which a slot counts as cloudy and shows the bolt with a cloud (DEC-195). */
export const THUNDERSTORM_CLOUDY_PERCENT = 50;
/**
 * Equal half-open slots covering each visible calendar-day portion. With the
 * data's timestamps, a day portion gets no more slots than it has data points,
 * so a zoomed-in chart shows no more icons than the data's resolution
 * (e.g. one per hour, REQ-571).
 */
export function buildIconSlots(days: { id: string; start: number; end: number }[], visibleStart: number, visibleEnd: number, pixelsPerMs: number, footprintPx: number, timestamps?: readonly number[]): IconSlot[] {
  return days.flatMap(day => {
    const start = Math.max(day.start, visibleStart), end = Math.min(day.end, visibleEnd);
    const fitting = Math.floor(Math.max(0, end - start) * pixelsPerMs / footprintPx);
    const count = timestamps ? Math.min(fitting, timestamps.filter(ts => ts >= start && ts < end).length) : fitting;
    if (count < 1) return [];
    return Array.from({ length: count }, (_, i) => {
      const slotStart = start + (end - start) * i / count;
      const slotEnd = start + (end - start) * (i + 1) / count;
      return { id: `${day.id}-${i}`, start: slotStart, end: slotEnd, center: (slotStart + slotEnd) / 2 };
    });
  });
}
const isFiniteNumber = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);
/**
 * Aggregate only the harmonized active main-chain data, never raw forecasts. Each slot with a thunderstorm gets its
 * most severe code and its symbol after DEC-195 (REQ-924): the bolt with a cloud as soon as precipitation
 * falls in the slot (an hour with more than 0 mm) or the cloud cover reaches 50 % (an hour with at least 50 %), else
 * the large bolt alone. Missing values count as neither.
 */
export function aggregateThunderstorms(slots: IconSlot[], data: DataPoint[]): ThunderstormSlot[] {
  const storms: { time: number; code: number }[] = [];
  const cloudTimes: number[] = [];
  for (const point of data) {
    const value = point.value;
    if (!isFiniteNumber(value)) continue;
    if (point.variable === "weather_code" && THUNDERSTORM_CODES.includes(value)) {
      storms.push({ time: normalizeTimestamp(point.timestamp), code: value });
    } else if (
      (point.variable === "precipitation" && value > 0) ||
      (point.variable === "cloud_cover" && value >= THUNDERSTORM_CLOUDY_PERCENT)
    ) {
      cloudTimes.push(normalizeTimestamp(point.timestamp));
    }
  }
  return slots.flatMap(slot => {
    const within = (time: number) => time >= slot.start && time < slot.end;
    let code = 0;
    for (const storm of storms) if (within(storm.time)) code = Math.max(code, storm.code);
    if (!code) return [];
    const symbol: ThunderstormSymbol = cloudTimes.some(within) ? "cloud" : "bolt";
    return [{ ...slot, code, symbol }];
  });
}
