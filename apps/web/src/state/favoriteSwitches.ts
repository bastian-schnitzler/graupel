// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The switches the favourites compare with (REQ-936): with model switching on the switches that apply now (none for
 * the auto chain), with it off `null`, where the star stands for every entry of a place and the list shows one entry
 * per place (`hasFavorite`, `shownFavorites`).
 */
import { useChainSelection } from "./chain.ts";
import { useModelSwitch, type ModelSwitch } from "./modelSwitch.ts";

export function useFavoriteSwitches(): readonly ModelSwitch[] | null {
  const switchOn = useModelSwitch();
  const { switches } = useChainSelection();
  return switchOn ? switches : null;
}
