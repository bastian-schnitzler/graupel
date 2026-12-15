// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The model header of a series that begins with a rapid update cycle (REQ-939, REQ-930): in Central Europe Open-Meteo
 * fills ICON-D2 first from ICON-D2-RUC, and its run segments name that run first (`RunSegment.model_name`). The core
 * splits a header per run and names every part after the chain's model, so both parts would read "ICON-D2". Here the
 * chart's input gets a header part of its own for those hours: a chain entry named after the cycle's short name ("RUC",
 * the cycle's name without the model's), ending where the cycle's data end, i.e. at the hour after its last value; the
 * model's own entry ("ICON-D2") follows from there. The part keeps the model's catalogue id (header colour, REQ-443,
 * REQ-934) and names the model it belongs to (`partOf`): its info button opens the model's popover (ModelHeaderInfo).
 * The model's entry keeps all its run segments, so the tooltip still names the run of each hour; the values stay the
 * model's (`DataPoint.model`). Only the chart's input changes: the forecast result, the chain cards and the popover stay
 * as they are. The embedded chart, the full-screen view and the copied or saved picture all draw this input.
 */
import { normalizeTimestamp, type ChainModelResult } from "@graupel/download";

const HOUR_MS = 3_600_000;

/** A model of the chart's chain; a header part of its own (REQ-939) names the chain model it belongs to. */
export type HeaderChainModel = ChainModelResult & {
  /** Name of the chain model whose hours this header part shows (its run segments' first run). */
  partOf?: string;
};

/**
 * Short name of a rapid update cycle's header part (REQ-939): the cycle's name without the model's ("ICON-D2-RUC" of
 * "ICON-D2" is "RUC"); its full name where it does not begin with the model's.
 */
export function rapidPartName(cycle: string, model: string): string {
  const prefix = `${model}-`;
  return cycle.startsWith(prefix) && cycle.length > prefix.length ? cycle.slice(prefix.length) : cycle;
}

function time(value: string | null | undefined): number {
  if (!value) return Number.NaN;
  try {
    return normalizeTimestamp(value);
  } catch {
    return Number.NaN;
  }
}

/**
 * The chain with a header part of its own for the hours of a rapid update cycle (REQ-939), before the model's entry.
 * Only where the model's first run segment names another model than a later one (ICON-D2-RUC before ICON-D2) and its
 * end lies inside the model's slice; else the entry stays as it is (one header for the model). `now` is the forecast
 * start (`timeline.now`) the slices are counted from.
 */
export function splitRapidUpdateHeaders<T extends ChainModelResult>(
  chain: readonly T[],
  now: string | null | undefined,
): (T & HeaderChainModel)[] {
  const start = time(now);
  const names = new Set(chain.map((entry) => entry.model));
  const result: (T & HeaderChainModel)[] = [];
  let previousEnd = 0;
  for (const entry of chain) {
    const [first, ...later] = entry.runSegments ?? [];
    const cycle = first?.model_name;
    const end = (time(first?.valid_until) - start) / HOUR_MS;
    const name = cycle ? rapidPartName(cycle, entry.model) : "";
    if (
      first &&
      cycle &&
      later.some((segment) => segment.model_name && segment.model_name !== cycle) &&
      end > previousEnd &&
      end < entry.sliceEndHours &&
      !names.has(name)
    ) {
      // The part takes the model's id (colour) and its quantities; its own short name, never the model's ("D2").
      const part: T & HeaderChainModel = {
        ...entry,
        model: name,
        shortName: name,
        sliceEndHours: end,
        configuredHours: end,
        runSegments: [{ ...first }],
        partOf: entry.model,
      };
      delete part.replaces;
      result.push(part);
    }
    result.push(entry);
    previousEnd = Math.max(previousEnd, entry.sliceEndHours);
  }
  return result;
}

/** Header name → name of the chain model it belongs to, for the header parts of `chain` (REQ-939). */
export function headerParts(chain: readonly { model: string; partOf?: string }[]): Map<string, string> {
  const parts = new Map<string, string>();
  for (const entry of chain) if (entry.partOf) parts.set(entry.model, entry.partOf);
  return parts;
}

/** The chart's input with the header parts of `splitRapidUpdateHeaders` (REQ-939). */
export function withRapidUpdateHeaders<T extends { chain: ChainModelResult[]; timeline: { now?: string } }>(
  input: T,
): T {
  const chain = splitRapidUpdateHeaders(input.chain, input.timeline.now);
  return chain.length === input.chain.length ? input : { ...input, chain };
}
