// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Model switching (REQ-932, REQ-933, REQ-935): with the setting "Model switching" on, a model of the weather chain can
 * be replaced by another model of the same time category that has data at the place.
 *
 * - Time category of a model by its catalogue horizon (`max_forecast_hours`): short up to and including 72 h, medium up
 *   to and including 192 h (8 days), long beyond.
 * - A switch belongs to a slot of the auto chain: its category and its rank among the auto chain's models of that
 *   category (DEC-206: in a chain with two models of one category, e.g. the USA with NBM and ECMWF IFS, each link is
 *   switched on its own). A switch holds the catalogue id of the chosen model.
 * - Candidates of a slot: active catalogue models of the same category, no blends or statistical products (Seamless,
 *   Best match, ensemble means, NBM; DEC-203, the AI models stay), whose domain contains the place with the auto chain's
 *   edge margin, and whose horizon fits between the neighbouring links (at least `MIN_EXTENSION_HOURS` beyond the link
 *   before, and the link after at least as much beyond it), as in the auto chain.
 * - At a new place the switches apply to the slots of its auto chain; a slot of rank 0 whose category the new auto
 *   chain lacks is added by its horizon. If a switched model has no data there or does not fit, every switch is dropped
 *   (REQ-935). Switches live for the visit only (DEC-205).
 */
import {
  DOMAIN_MARGIN_DEG,
  FALLBACK_EXCLUDED,
  MIN_EXTENSION_HOURS,
  type AutoChainResolver,
  type WeatherModel,
} from "@graupel/download";
import { useSyncExternalStore } from "react";
import { decodeBoolean, encodeBoolean, storedChoice } from "./storedChoice.ts";

// --- setting (REQ-932) -----------------------------------------------------------------------------------------------

export const MODEL_SWITCH_STORAGE_KEY = "graupel.modelSwitch";

/** Model switching without an own choice: off (REQ-932). */
export const DEFAULT_MODEL_SWITCH = false;

/**
 * Own choice whether models of the weather chain can be switched (REQ-932), in the tab Models of the settings. Off, the
 * default, is not stored; on is (`"true"`).
 */
export const modelSwitchChoice = storedChoice<boolean>(MODEL_SWITCH_STORAGE_KEY, decodeBoolean, encodeBoolean);

/** Whether model switching is on: the stored choice, else off. */
export function readModelSwitch(): boolean {
  return modelSwitchChoice.read() ?? DEFAULT_MODEL_SWITCH;
}

/** Stores the choice (off removes the stored choice) and tells every `useModelSwitch()`. */
export function setModelSwitch(on: boolean): void {
  modelSwitchChoice.set(on === DEFAULT_MODEL_SWITCH ? null : on);
}

/** Whether model switching is on for this page (REQ-932). */
export function useModelSwitch(): boolean {
  const [choice] = modelSwitchChoice.use();
  return choice ?? DEFAULT_MODEL_SWITCH;
}

// --- time categories (REQ-933) ---------------------------------------------------------------------------------------

export type TimeCategory = "short" | "medium" | "long";

/** Upper end (inclusive) of the short and the medium category in hours. */
export const SHORT_MAX_HOURS = 72;
export const MEDIUM_MAX_HOURS = 192;

/** Time category of a horizon in hours (catalogue `max_forecast_hours`). */
export function timeCategory(hours: number): TimeCategory {
  if (hours <= SHORT_MAX_HOURS) return "short";
  if (hours <= MEDIUM_MAX_HOURS) return "medium";
  return "long";
}

/** Catalogue horizon of a chain model (the chain's own end may be moved, REQ-481). */
export function catalogueHours(model: Pick<WeatherModel, "max_forecast_hours" | "max_forecast_horizon_hours">): number {
  const hours = model.max_forecast_hours ?? model.max_forecast_horizon_hours;
  return typeof hours === "number" && Number.isFinite(hours) ? hours : 0;
}

// --- slots and switches ----------------------------------------------------------------------------------------------

/** Slot of a chain link: its time category and its rank among the links of that category. */
export interface ChainSlot {
  category: TimeCategory;
  rank: number;
}

/** A switched slot: the catalogue id of the chosen model. */
export interface ModelSwitch extends ChainSlot {
  model: string;
}

export const slotKey = (slot: ChainSlot): string => `${slot.category}:${slot.rank}`;

/** The slots of a chain's links, in chain order. */
export function chainSlots(chain: readonly WeatherModel[]): ChainSlot[] {
  const counts: Record<TimeCategory, number> = { short: 0, medium: 0, long: 0 };
  return chain.map((model) => {
    const category = timeCategory(catalogueHours(model));
    const rank = counts[category];
    counts[category] += 1;
    return { category, rank };
  });
}

const CATEGORY_ORDER: Readonly<Record<TimeCategory, number>> = { short: 0, medium: 1, long: 2 };

/** One link of a chain with switches: the model and the slot it fills; `switched` when a switch chose it. */
export interface SwitchedLink {
  model: WeatherModel;
  slot: ChainSlot;
  switched: boolean;
}

/**
 * The auto chain with the switches applied, link by link; null when a switch cannot apply (its slot is missing with a
 * rank above 0, or its model is unknown). A switch of rank 0 whose category the chain lacks is added by its category.
 * Does not check domains or horizons (see `switchesFit`).
 */
export function applySwitchLinks(
  auto: readonly WeatherModel[],
  switches: readonly ModelSwitch[],
  available: Readonly<Record<string, WeatherModel>>,
): SwitchedLink[] | null {
  const slots = chainSlots(auto);
  const bySlot = new Map(switches.map((entry) => [slotKey(entry), entry]));
  const links: SwitchedLink[] = auto.map((model, index) => {
    const slot = slots[index]!;
    const entry = bySlot.get(slotKey(slot));
    if (!entry) return { model, slot, switched: false };
    bySlot.delete(slotKey(slot));
    const chosen = available[entry.model];
    return chosen ? { model: { ...chosen }, slot, switched: true } : { model, slot, switched: false };
  });
  if (switches.some((entry) => !available[entry.model])) return null;
  for (const entry of bySlot.values()) {
    if (entry.rank > 0) return null;
    const chosen = available[entry.model]!;
    const slot = { category: entry.category, rank: 0 };
    const at = links.findIndex((link) => CATEGORY_ORDER[link.slot.category] > CATEGORY_ORDER[entry.category]);
    const link = { model: { ...chosen }, slot, switched: true };
    if (at < 0) links.push(link);
    else links.splice(at, 0, link);
  }
  return links;
}

/** Whether a horizon fits between the links before and after (`MIN_EXTENSION_HOURS`, as in the auto chain). */
export function fitsBetween(hours: number, before: WeatherModel | undefined, after: WeatherModel | undefined): boolean {
  if (before && hours < catalogueHours(before) + MIN_EXTENSION_HOURS) return false;
  if (after && catalogueHours(after) < hours + MIN_EXTENSION_HOURS) return false;
  return true;
}

/** Whether a model may stand in a switch list at all: no blend, ensemble or statistical product (DEC-203). */
export function isSwitchableModel(id: string): boolean {
  return !id.includes("seamless") && !id.includes("ensemble") && !FALLBACK_EXCLUDED.has(id);
}

/** Domain test of the resolver with the auto chain's edge margin; false for a model without a known domain. */
export function hasDataAt(resolver: Pick<AutoChainResolver, "domainContains">, id: string, lat: number, lon: number): boolean {
  return resolver.domainContains(id, lat, lon, DOMAIN_MARGIN_DEG) === true;
}

/**
 * Whether the switched links can stand at the place (REQ-935): every switched model has data there and every
 * switched link fits between its neighbours.
 */
export function switchesFit(
  links: readonly SwitchedLink[],
  resolver: Pick<AutoChainResolver, "domainContains">,
  lat: number,
  lon: number,
): boolean {
  return links.every((link, index) => {
    if (!link.switched) return true;
    const id = link.model.id ?? "";
    return (
      hasDataAt(resolver, id, lat, lon) &&
      fitsBetween(catalogueHours(link.model), links[index - 1]?.model, links[index + 1]?.model)
    );
  });
}

/**
 * Candidates of a link in the switched chain (REQ-933): the model of the auto chain in this slot first (it is offered
 * as "(default)"), then the other models of the slot's category with data at the place that fit between the
 * neighbours, finest grid first (equal grids: longer horizon first, then by name). The model now in the link is among
 * them. Returns only the auto model's entry when there is no alternative.
 */
export function switchCandidates(
  links: readonly SwitchedLink[],
  index: number,
  autoModel: WeatherModel | undefined,
  available: Readonly<Record<string, WeatherModel>>,
  resolver: Pick<AutoChainResolver, "domainContains">,
  lat: number,
  lon: number,
): WeatherModel[] {
  const link = links[index];
  if (!link) return [];
  const before = links[index - 1]?.model;
  const after = links[index + 1]?.model;
  const autoId = autoModel?.id;
  const others = Object.values(available).filter((model) => {
    const id = model.id;
    if (!id || id === autoId || model.active === false || !isSwitchableModel(id)) return false;
    const hours = catalogueHours(model);
    return (
      timeCategory(hours) === link.slot.category &&
      fitsBetween(hours, before, after) &&
      hasDataAt(resolver, id, lat, lon)
    );
  });
  const resolution = (model: WeatherModel) => model.spatial_resolution_km ?? Number.POSITIVE_INFINITY;
  others.sort(
    (a, b) =>
      resolution(a) - resolution(b) ||
      catalogueHours(b) - catalogueHours(a) ||
      a.name.localeCompare(b.name),
  );
  const auto = autoId ? available[autoId] ?? autoModel : autoModel;
  return auto ? [auto, ...others] : others;
}

/** Whether a link has a model to switch to: a candidate other than the model now in it. */
export function hasAlternative(candidates: readonly WeatherModel[], current: WeatherModel): boolean {
  return candidates.some((model) => model.id !== current.id);
}

/** The switches after choosing `model` for `slot`; the auto model's id removes the slot's switch. */
export function withSwitch(
  switches: readonly ModelSwitch[],
  slot: ChainSlot,
  model: string,
  autoId: string | undefined,
): ModelSwitch[] {
  const rest = switches.filter((entry) => slotKey(entry) !== slotKey(slot));
  return model === autoId ? rest : [...rest, { ...slot, model }];
}

// --- switches as stored with a favourite (REQ-936) -------------------------------------------------------------------

const TIME_CATEGORIES: ReadonlySet<string> = new Set(["short", "medium", "long"]);

/** The switches in chain order: by category (short, medium, long), then by rank. */
export function sortedSwitches(switches: readonly ModelSwitch[]): ModelSwitch[] {
  return [...switches].sort(
    (a, b) => CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category] || a.rank - b.rank,
  );
}

/**
 * Switches read from storage or a file (REQ-936): `[]` when there are none (`undefined`), `null` when the value is not
 * a list of switches (a slot is a time category and a whole rank from 0, the model a catalogue id; each slot at most
 * once). Only the fields of `ModelSwitch` are kept, in chain order (`sortedSwitches`).
 */
export function parseSwitches(value: unknown): ModelSwitch[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const result: ModelSwitch[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) return null;
    const { category, rank, model } = entry as Record<string, unknown>;
    if (typeof category !== "string" || !TIME_CATEGORIES.has(category)) return null;
    if (typeof rank !== "number" || !Number.isInteger(rank) || rank < 0) return null;
    if (typeof model !== "string" || model.trim() === "") return null;
    const item: ModelSwitch = { category: category as TimeCategory, rank, model };
    if (result.some((other) => slotKey(other) === slotKey(item))) return null;
    result.push(item);
  }
  return sortedSwitches(result);
}

/** Text that is the same for the same switches in any order (`""` for none). */
export function switchesKey(switches: readonly ModelSwitch[] | undefined): string {
  return sortedSwitches(switches ?? [])
    .map((entry) => `${slotKey(entry)}=${entry.model}`)
    .join(",");
}

/** Whether two lists hold the same switches (order does not matter; none on both sides is the same). */
export function sameSwitches(a: readonly ModelSwitch[] | undefined, b: readonly ModelSwitch[] | undefined): boolean {
  return switchesKey(a) === switchesKey(b);
}

// --- the switch dialog (REQ-933) -------------------------------------------------------------------------------------

/** The link whose switch dialog is open: the model's name and id as the chain has them. */
export interface SwitchDialogRequest {
  name: string;
  id?: string;
}

let openRequest: SwitchDialogRequest | null = null;
const dialogListeners = new Set<() => void>();

/** Opens the switch dialog for a model of the weather chain (the info popover closes itself). */
export function openSwitchDialog(request: SwitchDialogRequest | null): void {
  openRequest = request;
  for (const listener of dialogListeners) listener();
}

const subscribeDialog = (listener: () => void) => {
  dialogListeners.add(listener);
  return () => {
    dialogListeners.delete(listener);
  };
};

/** The model whose switch dialog is open, or null. */
export function useSwitchDialogRequest(): SwitchDialogRequest | null {
  return useSyncExternalStore(subscribeDialog, () => openRequest, () => null);
}
