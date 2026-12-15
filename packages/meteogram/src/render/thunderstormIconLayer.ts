// SPDX-License-Identifier: MPL-2.0
// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was
// not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
import { LIGHT_THEME, type MeteogramTheme } from "../core/theme";
import type { ThunderstormSlot, ThunderstormSymbol } from "../core/thunderstormIcons";
import { canonicalTimestamp } from "../core/timeline";
import type { MeteogramLayout, MeteogramRenderMode } from "../core/viewLayout";
import { h, type VNode } from "./vnode";

export type ThunderstormIcon = ThunderstormSlot;

/*!
 * Glyphs "zap" and "cloud-lightning" from Lucide (https://lucide.dev),
 * @license ISC, Copyright (c) 2026 Lucide Icons and Contributors. Inlined so
 * the core has no dependencies; full notice in THIRD_PARTY_LICENSES.md.
 */
const ZAP_PATHS = [
  "M15.914 4a1.5 1.5 0 00-2.474-1.561l-9 9A1.5 1.5 0 005.5 14h4.002a.5.5 0 01.471.666L8.086 20a1.5 1.5 0 002.475 1.56l9-9A1.5 1.5 0 0018.5 10h-3.997a.5.5 0 01-.472-.667z",
];
const CLOUD_LIGHTNING_PATHS = [
  "M6 16.326A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 .5 8.973",
  "m13 12-3 5h4l-3 5",
];

/**
 * The glyph per symbol (REQ-924): the large bolt alone, filled so it reads at icon size, or the bolt
 * with a cloud. Both in the same 14×14 box.
 */
const GLYPHS: Record<ThunderstormSymbol, { name: string; paths: string[]; filled: boolean }> = {
  bolt: { name: "zap", paths: ZAP_PATHS, filled: true },
  cloud: { name: "cloud-lightning", paths: CLOUD_LIGHTNING_PATHS, filled: false },
};

/** A 24×24 line icon drawn into a 14×14 box centred on the origin. */
function lineIcon(
  name: string,
  paths: string[],
  color: string,
  strokeWidth: number,
  filled: boolean,
): VNode {
  return h(
    "svg",
    {
      xmlns: "http://www.w3.org/2000/svg",
      width: 14,
      height: 14,
      viewBox: "0 0 24 24",
      fill: filled ? color : "none",
      stroke: color,
      "stroke-width": strokeWidth,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      class: `lucide lucide-${name}`,
      "aria-hidden": "true",
      x: -7,
      y: -7,
    },
    paths.map((d) => h("path", { d })),
  );
}

export interface ThunderstormIconLayerProps {
  icons: ThunderstormIcon[];
  /** Top of the area; glyphs sit just below it. */
  top: number;
  getX: (ts: number) => number;
  layout: MeteogramLayout;
  instance: MeteogramRenderMode;
  theme?: MeteogramTheme;
}

/**
 * Fixed-size thunderstorm glyphs (weather codes 95, 96, 99) per icon slot: exactly one glyph per slot, the large bolt
 * or the bolt with a cloud after the slot's symbol (REQ-924, DEC-195).
 */
export function thunderstormIconLayer({
  icons,
  top,
  getX,
  layout,
  instance,
  theme = LIGHT_THEME,
}: ThunderstormIconLayerProps): VNode[] {
  const colors = theme.thunderstormIcon;
  return icons.map((icon) => {
    const glyph = GLYPHS[icon.symbol];
    return h(
      "g",
      {
        key: icon.id,
        "data-testid": "thunderstorm-icon",
        "data-weather-code": icon.code,
        "data-thunderstorm-symbol": icon.symbol,
        "data-interval-start": canonicalTimestamp(icon.start),
        "data-interval-end": canonicalTimestamp(icon.end),
        "data-center-x": getX(icon.center),
        "data-render-mode": instance,
        transform: `translate(${getX(icon.center)}, ${top + 11 * layout.windIconScaleY})`,
      },
      h(
        "g",
        { transform: `scale(${layout.windIconScaleX} ${layout.windIconScaleY})` },
        h("circle", {
          r: "8",
          fill: colors.background,
          stroke: colors.outline,
          "stroke-width": "0.6",
        }),
        lineIcon(glyph.name, glyph.paths, colors.glyph, 1.8, glyph.filled),
      ),
    );
  });
}
