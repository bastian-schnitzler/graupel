// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
import { useT, type MessageKey } from "../../i18n/index.ts";
import { setAvalancheButton, useAvalancheButton } from "../../state/index.ts";
import type { SettingsSectionProps } from "./sections.tsx";

/** Choices of the section, in this order: yes, no. */
const CHOICES: readonly { value: boolean; label: MessageKey }[] = [
  { value: true, label: "settings.avalancheButton.yes" },
  { value: false, label: "settings.avalancheButton.no" },
];

/**
 * Section "Show the avalanche report button" of the tab Design (REQ-920), on the website and in the installed app:
 * Yes shows the button that opens the avalanche report of the place's warning region (REQ-922) and lets the page look
 * that region up (REQ-921); No, the default, fetches nothing about avalanche reports. Chosen like the colour mode; the
 * page follows at once.
 */
export function AvalancheButtonSettings({ titleId }: SettingsSectionProps) {
  const t = useT();
  const on = useAvalancheButton();
  return (
    <div className="settings__choices" role="radiogroup" aria-labelledby={titleId}>
      {CHOICES.map(({ value, label }) => (
        <label key={label} className="settings__choice">
          <input
            type="radio"
            name="graupel-avalanche-button"
            value={value ? "yes" : "no"}
            checked={on === value}
            onChange={() => setAvalancheButton(value)}
          />
          {t(label)}
        </label>
      ))}
    </div>
  );
}
