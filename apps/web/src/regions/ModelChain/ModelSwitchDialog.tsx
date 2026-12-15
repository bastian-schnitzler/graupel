// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The switch dialog of a weather chain model (REQ-933): opened by the switch button in the model's info
 * (`openSwitchDialog`); the info popover or the phone's info dialog closes itself, so the dialog lives here, once per
 * page. A dropdown with the models of the link's time category that have data at the place, the auto model first with
 * "(default)", then the buttons Cancel and Apply.
 */
import type { WeatherModel } from "@graupel/download";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Dialog } from "../../dialogs/Dialog.tsx";
import { useI18n, useT } from "../../i18n/index.ts";
import {
  catalogueHours,
  openSwitchDialog,
  useOptionalChainSelection,
  useSwitchDialogRequest,
  type SwitchOptions,
} from "../../state/index.ts";
import "./ModelSwitchDialog.css";

/** Text of one entry: "name (publisher, horizon h)", the auto model with "(default)" behind it. */
export function switchOptionLabel(
  model: WeatherModel,
  isAuto: boolean,
  t: ReturnType<typeof useT>,
  locale: string,
): string {
  const hours = catalogueHours(model).toLocaleString(locale);
  const text = model.provider
    ? t("modelSwitch.option", { model: model.name, provider: model.provider, hours })
    : t("modelSwitch.optionNoProvider", { model: model.name, hours });
  return isAuto ? `${text} ${t("modelSwitch.default")}` : text;
}

function SwitchForm({ options, onClose }: { options: SwitchOptions; onClose: () => void }) {
  const t = useT();
  const { locale } = useI18n();
  const selectId = useId();
  const selectRef = useRef<HTMLSelectElement>(null);
  const [selected, setSelected] = useState(options.current.id ?? "");
  const autoId = options.auto?.id;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (selected && selected !== options.current.id) options.choose(selected);
    onClose();
  };

  return (
    <Dialog
      title={t("modelSwitch.title")}
      onClose={onClose}
      initialFocus={selectRef}
      className="switch-dialog"
      testId="model-switch-dialog"
    >
      <form className="switch-dialog__form" onSubmit={submit}>
        <label className="switch-dialog__label" htmlFor={selectId}>
          {t("modelSwitch.label", {
            category: t(`modelSwitch.category.${options.slot.category}`),
            model: options.current.name,
          })}
        </label>
        <select
          ref={selectRef}
          id={selectId}
          className="switch-dialog__select"
          value={selected}
          onChange={(event) => setSelected(event.currentTarget.value)}
          data-testid="model-switch-select"
        >
          {options.candidates.map((model) => (
            <option key={model.id ?? model.name} value={model.id ?? ""}>
              {switchOptionLabel(model, model.id !== undefined && model.id === autoId, t, locale)}
            </option>
          ))}
        </select>
        <div className="switch-dialog__actions">
          <button type="button" className="switch-dialog__button" onClick={onClose}>
            {t("modelSwitch.cancel")}
          </button>
          <button type="submit" className="switch-dialog__button switch-dialog__button--ok">
            {t("modelSwitch.apply")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Host of the switch dialog, inside the `ChainProvider`. Shows nothing while no dialog is asked for, and closes the
 * request when the link has nothing to switch to any more (setting switched off, place changed, data not loaded).
 */
export function ModelSwitchDialog() {
  const request = useSwitchDialogRequest();
  const selection = useOptionalChainSelection();
  const options =
    request && selection
      ? selection.switchOptions({ name: request.name, ...(request.id ? { id: request.id } : {}) })
      : null;
  const shown = Boolean(options?.switchable);
  useEffect(() => {
    if (request && !shown) openSwitchDialog(null);
  }, [request, shown]);
  if (!request || !options?.switchable) return null;
  return (
    <SwitchForm
      key={`${request.id ?? request.name}:${options.index}`}
      options={options}
      onClose={() => openSwitchDialog(null)}
    />
  );
}
