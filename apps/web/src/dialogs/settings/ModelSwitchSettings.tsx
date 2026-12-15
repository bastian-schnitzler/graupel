// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
import { useT } from "../../i18n/index.ts";
import { setModelSwitch, useModelSwitch } from "../../state/index.ts";
import type { SettingsSectionProps } from "./sections.tsx";

/**
 * Section "Model switching" of the tab Models (REQ-932), after the model headers: on, a model of the weather chain can
 * be replaced by another model of its time category in the model's info (REQ-933). Off, the default, shows no switch
 * buttons and puts a switched chain back to the auto chain at once.
 */
export function ModelSwitchSettings({ titleId }: SettingsSectionProps) {
  const t = useT();
  const on = useModelSwitch();
  return (
    <div className="settings__group" role="group" aria-labelledby={titleId}>
      <label className="settings__choice">
        <input
          type="checkbox"
          checked={on}
          onChange={(event) => setModelSwitch(event.currentTarget.checked)}
        />
        {t("settings.modelSwitch.enabled")}
      </label>
      <p className="settings__text">{t("settings.modelSwitch.text")}</p>
    </div>
  );
}
