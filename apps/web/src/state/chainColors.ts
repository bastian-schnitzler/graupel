// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Colours of the model chains (REQ-443, colours from REQ-456 variant C3): the weather chain in blue, the cloud chain in
 * slate, already paler at the first model and fading further from left to right. Each shade is the chain's base colour
 * mixed with the card background: in light mode over the white card, in dark mode over the dark card with
 * 25 % + 75 % of the share (so the shades stay strong enough on the dark surface). With three models the shares are
 * 72 %, 46 % and 24 %; other chain lengths are spread over the same curve. The meteogram draws each model header in
 * the model's shade of the weather chain (`modelHeaderColors`), taken from the models it draws
 * (`drawnModelHeaderColors`, REQ-770), and never in the meteogram's own orange.
 */
import type { ChainModelResult, WeatherModel } from "@graupel/download";
import { useMemo } from "react";
import { useChainSelection } from "./chain.ts";
import { usePageTheme, type PageTheme } from "./pageTheme.ts";

/** `main`: the weather chain, `cloud`: the cloud chain. */
export type ChainKind = "main" | "cloud";

/** Shade of one model: the fill colour and the text colour on it. */
export interface ChainShade {
  /** Hex colour of the card's top bar, its range badge and (weather chain) the meteogram header. */
  color: string;
  /** Text colour on `color`: dark in light mode, white in dark mode (REQ-456). */
  text: string;
  /** Whether the shade is of the switched models' orange (REQ-934) instead of the chain's own colour. */
  switched?: boolean;
}

/**
 * Text colours on a shade; the meteogram gets them as `modelHeader.text` and `.contrastText`. Both keep every shade of
 * their mode at a contrast of at least 4.5:1 (WCAG AA).
 */
export const TEXT_DARK = "#000000";
export const TEXT_LIGHT = "#ffffff";

/** Base colour of each chain (REQ-456): blue for the weather chain, slate for the cloud chain. */
export const CHAIN_BASE_COLORS: Readonly<Record<ChainKind, string>> = {
  main: "#1f6fd1",
  cloud: "#556579",
};

/**
 * Base colour of a switched model of the weather chain (REQ-934): a red-orange, mixed like the blue with the same
 * shares, so a position keeps its tone (first, middle, last) and only the hue changes. Redder than the meteogram's own
 * oranges (`#f59e0b`, `#d97706`), which the page never shows in a header (REQ-770).
 */
export const SWITCHED_BASE_COLOR = "#e8590c";

/** A model boundary in the meteogram: thin solid line in the chain's colour, partly transparent. */
export interface BoundaryStyle {
  color: string;
  opacity: number;
}

/**
 * Model boundaries in the meteogram per colour mode and chain (REQ-523): the chain's base colour, in dark mode the
 * lighter shade of the same hue so the line stands out on the dark card.
 */
export const BOUNDARY_STYLES: Readonly<Record<PageTheme, Readonly<Record<ChainKind, BoundaryStyle>>>> = {
  light: { main: { color: "#1f6fd1", opacity: 0.6 }, cloud: { color: "#556579", opacity: 0.6 } },
  dark: { main: { color: "#5e97de", opacity: 0.7 }, cloud: { color: "#8794a6", opacity: 0.7 } },
};

/**
 * Background of the chain cards per colour mode: `--color-surface` in styles/tokens.css (a test keeps both in step).
 * The shades are mixed over it.
 */
export const CARD_BACKGROUNDS: Readonly<Record<PageTheme, string>> = {
  light: "#ffffff",
  dark: "#1a2129",
};

/** Share of the base colour at the first, middle and last model (REQ-456: 72 %, 46 %, 24 % for three models). */
export const CHAIN_SHARES = [0.72, 0.46, 0.24] as const;

/** Share of the base colour at position `t` (0 first model, 1 last), linear between the points of `CHAIN_SHARES`. */
export function chainShare(t: number): number {
  const [first, middle, last] = CHAIN_SHARES;
  const clamped = Math.max(0, Math.min(1, t));
  return clamped <= 0.5
    ? first + (middle - first) * (clamped / 0.5)
    : middle + (last - middle) * ((clamped - 0.5) / 0.5);
}

function channels(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

function hex(channel: number): string {
  return Math.floor(Math.max(0, Math.min(255, channel)) + 0.5)
    .toString(16)
    .padStart(2, "0");
}

/** `#rrggbb` of `color` laid over `background` with opacity `share` (0–1). */
export function mixColors(color: string, background: string, share: number): string {
  const top = channels(color);
  const bottom = channels(background);
  return `#${top.map((value, i) => hex(value * share + bottom[i]! * (1 - share))).join("")}`;
}

/**
 * The shades of a chain of `count` models, in chain order. `background` is the card colour the shades are mixed over;
 * by default the page's card colour of the mode (`CARD_BACKGROUNDS`). `switched` marks the positions of the weather
 * chain whose model differs from the auto chain's (REQ-934): those take the orange instead of the blue, with the tone
 * of their position.
 */
export function chainShades(
  count: number,
  kind: ChainKind,
  theme: PageTheme,
  background: string = CARD_BACKGROUNDS[theme],
  switched: readonly boolean[] = [],
): ChainShade[] {
  const n = Math.max(0, Math.floor(count));
  const text = theme === "dark" ? TEXT_LIGHT : TEXT_DARK;
  return Array.from({ length: n }, (_, index) => {
    const share = chainShare(n > 1 ? index / (n - 1) : 0);
    const opacity = theme === "dark" ? 0.25 + 0.75 * share : share;
    const orange = kind === "main" && switched[index] === true;
    return {
      color: mixColors(orange ? SWITCHED_BASE_COLOR : CHAIN_BASE_COLORS[kind], background, opacity),
      text,
      ...(orange ? { switched: true } : {}),
    };
  });
}

/** Which models of `models` are switched (REQ-934): by catalogue id in `switchedModels`. */
function switchedFlags(models: readonly Pick<WeatherModel, "id">[], switchedModels: ReadonlySet<string>): boolean[] {
  return models.map((model) => model.id !== undefined && switchedModels.has(model.id));
}

const NONE: ReadonlySet<string> = new Set();

/**
 * Meteogram header colour per model (catalogue id, else name): the model's shade in the weather chain, orange for the
 * switched models (`switchedModels`, catalogue ids, REQ-934).
 */
export function modelHeaderColors(
  models: readonly WeatherModel[],
  theme: PageTheme,
  switchedModels: ReadonlySet<string> = NONE,
): Record<string, string> {
  const shades = chainShades(models.length, "main", theme, undefined, switchedFlags(models, switchedModels));
  const colors: Record<string, string> = {};
  models.forEach((model, index) => {
    const key = model.id || model.name;
    if (key && !(key in colors)) colors[key] = shades[index]!.color;
  });
  return colors;
}

/** A model of the chain the meteogram draws: what its header is looked up by, and the model it replaces (REQ-767). */
export type DrawnChainModel = Pick<ChainModelResult, "model" | "id" | "replaces">;

/**
 * Header colours of the models the meteogram draws (REQ-770): the drawn chain (the result's `chain`) decides, not the
 * selected one, which may differ (the previous place's chart while the new one loads, an archived fetch, REQ-684). When
 * the drawn models are models of the selected chain in its order, each keeps the shade of its card (REQ-443), also
 * with a model of the chain left out; a replacement (REQ-767) counts as the model it replaces. Any other chain is
 * shaded over its own models in its order. Each colour is given by catalogue id and by name, as the meteogram looks it
 * up. A switched model of the selected chain (`switchedModels`, REQ-934) is orange, only while the drawn chain is the
 * selected one: a chart of another chain (the auto chain before the switch loads) stays blue.
 */
export function drawnModelHeaderColors(
  drawn: readonly DrawnChainModel[] | null | undefined,
  selected: readonly WeatherModel[],
  theme: PageTheme,
  switchedModels: ReadonlySet<string> = NONE,
): Record<string, string> {
  if (!drawn || drawn.length === 0) return modelHeaderColors(selected, theme, switchedModels);
  const positions = drawn.map((entry) => {
    const { model, id } = entry.replaces ?? entry;
    return selected.findIndex((candidate) => (id !== undefined && candidate.id === id) || candidate.name === model);
  });
  const inSelected = positions.every(
    (position, index) => position >= 0 && (index === 0 || position > positions[index - 1]!),
  );
  const shades = inSelected
    ? chainShades(selected.length, "main", theme, undefined, switchedFlags(selected, switchedModels))
    : chainShades(drawn.length, "main", theme);
  const colors: Record<string, string> = {};
  drawn.forEach((entry, index) => {
    const color = shades[inSelected ? positions[index]! : index]!.color;
    for (const key of [entry.id, entry.model]) if (key && !(key in colors)) colors[key] = color;
  });
  return colors;
}

/**
 * Header colour of a model the colours leave out (REQ-770): the first shade of the weather chain instead of the
 * meteogram's orange.
 */
export function defaultModelHeaderColor(theme: PageTheme): string {
  return chainShades(1, "main", theme)[0]!.color;
}

/**
 * Shades of a chain of `count` models in the page's colour mode; `switched` marks the positions of switched models
 * (REQ-934).
 */
export function useChainShades(count: number, kind: ChainKind, switched: readonly boolean[] = []): ChainShade[] {
  const theme = usePageTheme();
  const key = switched.map((flag) => (flag ? "1" : "0")).join("");
  return useMemo(
    () => chainShades(count, kind, theme, undefined, [...key].map((flag) => flag === "1")),
    [count, kind, theme, key],
  );
}

/**
 * Meteogram header colours in the page's colour mode: of the chain the meteogram draws (`drawn`, the shown result's
 * `chain`), measured against the selected weather chain (`drawnModelHeaderColors`, REQ-770), switched models orange
 * (REQ-934).
 */
export function useModelHeaderColors(drawn?: readonly DrawnChainModel[] | null): Record<string, string> {
  const theme = usePageTheme();
  const { models, switchedModels } = useChainSelection();
  return useMemo(
    () => drawnModelHeaderColors(drawn, models, theme, switchedModels),
    [drawn, models, theme, switchedModels],
  );
}
