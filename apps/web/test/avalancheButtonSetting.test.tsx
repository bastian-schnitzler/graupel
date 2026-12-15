// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * REQ-920: the tab Design of the settings offers, on the website and in the installed app, to show the avalanche report
 * button: Yes shows it (REQ-922) and lets the page look up the place's warning region (REQ-921), No (the default) does
 * neither. The choice is stored like the other settings; export and import are tested in settingsFile.test.tsx.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NoticesProvider } from "../src/components/ErrorCards.tsx";
import { ConfigProvider, DEFAULT_CONFIG } from "../src/config/index.ts";
import { DialogsProvider } from "../src/dialogs/index.ts";
import { I18nProvider, LANGUAGES, MESSAGES, type MessageKey } from "../src/i18n/index.ts";
import { Header } from "../src/regions/Header/index.ts";
import {
  AVALANCHE_BUTTON_STORAGE_KEY,
  DEFAULT_AVALANCHE_BUTTON,
  INSTALLED_DISPLAY_MODES,
  avalancheButtonChoice,
  readAvalancheButton,
  resetDisplaySettings,
  setAvalancheButton,
  useAvalancheButton,
} from "../src/state/index.ts";

const SECTION = "Show the “Avalanche report” button";

/** The page's own app mode (the settings popup reads `window.matchMedia`): the installed app when `installed`. */
function stubDisplay(installed: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: installed && query === INSTALLED_DISPLAY_MODES[0],
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
}

beforeEach(() => {
  window.localStorage.clear();
  resetDisplaySettings();
  stubDisplay(false);
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  resetDisplaySettings();
  vi.unstubAllGlobals();
});

/** Shows what `useAvalancheButton()` returns, as the button and the lookup will read it. */
function Probe() {
  return <output data-testid="probe">{useAvalancheButton() ? "on" : "off"}</output>;
}

function wrap(children: ReactNode) {
  return render(
    <ConfigProvider config={DEFAULT_CONFIG}>
      <I18nProvider languages={DEFAULT_CONFIG.languages} fallbackLanguage="en" browserLanguages={["en"]}>
        <NoticesProvider>
          <DialogsProvider>
            {children}
            <Probe />
          </DialogsProvider>
        </NoticesProvider>
      </I18nProvider>
    </ConfigProvider>,
  );
}

const popup = () => screen.getByRole("dialog", { name: "Settings" });
const openSettings = () => fireEvent.click(screen.getByRole("button", { name: "Settings" }));
const section = () => within(popup()).queryByRole("radiogroup", { name: SECTION });
const probe = () => screen.getByTestId("probe").textContent;

describe("avalanche report button setting (REQ-920)", () => {
  it("stands in the tab Design after colour mode and map, with Yes and No, No without a choice", () => {
    wrap(<Header />);
    openSettings();
    expect(within(popup()).getByRole("tab", { name: "Design" }).getAttribute("aria-selected")).toBe("true");
    const panel = within(popup()).getByRole("tabpanel");
    const headings = within(panel).getAllByRole("heading").map((heading) => heading.textContent);
    expect(headings.slice(0, 3)).toEqual(["Colour mode", "Map", SECTION]);
    const group = section()!;
    expect(within(group).getAllByRole("radio").map((radio) => radio.parentElement?.textContent)).toEqual(["Yes", "No"]);
    expect(DEFAULT_AVALANCHE_BUTTON).toBe(false);
    expect(readAvalancheButton()).toBe(false);
    expect(within(group).getByRole("radio", { name: "No" })).toHaveProperty("checked", true);
    expect(within(group).getByRole("radio", { name: "Yes" })).toHaveProperty("checked", false);
    expect(probe()).toBe("off");
  });

  it("Yes is stored and switches the page at once; No removes the stored choice", () => {
    wrap(<Header />);
    openSettings();
    fireEvent.click(within(section()!).getByRole("radio", { name: "Yes" }));
    expect(readAvalancheButton()).toBe(true);
    expect(window.localStorage.getItem(AVALANCHE_BUTTON_STORAGE_KEY)).toBe("true");
    expect(probe()).toBe("on");
    fireEvent.click(within(section()!).getByRole("radio", { name: "No" }));
    expect(readAvalancheButton()).toBe(false);
    expect(window.localStorage.getItem(AVALANCHE_BUTTON_STORAGE_KEY)).toBeNull();
    expect(probe()).toBe("off");
    // A choice made elsewhere (e.g. an import) shows at once.
    act(() => setAvalancheButton(true));
    expect(within(section()!).getByRole("radio", { name: "Yes" })).toHaveProperty("checked", true);
    expect(probe()).toBe("on");
  });

  it("keeps the choice for the next visit; anything else stored counts as no choice", () => {
    window.localStorage.setItem(AVALANCHE_BUTTON_STORAGE_KEY, "true");
    wrap(<Header />);
    expect(probe()).toBe("on");
    openSettings();
    expect(within(section()!).getByRole("radio", { name: "Yes" })).toHaveProperty("checked", true);
    cleanup();
    window.localStorage.setItem(AVALANCHE_BUTTON_STORAGE_KEY, "yes");
    expect(avalancheButtonChoice.read()).toBeNull();
    wrap(<Header />);
    expect(probe()).toBe("off");
  });

  it("is offered in the installed app too", () => {
    stubDisplay(true);
    wrap(<Header />);
    openSettings();
    const panel = within(popup()).getByRole("tabpanel");
    expect(within(panel).getAllByRole("heading").map((heading) => heading.textContent)).toEqual([
      "Colour mode",
      "Map",
      SECTION,
    ]);
    expect(section()).toBeTruthy();
  });

  it("is named in every language", () => {
    const keys: MessageKey[] = ["settings.avalancheButton", "settings.avalancheButton.yes", "settings.avalancheButton.no"];
    for (const language of LANGUAGES) {
      for (const key of keys) expect(MESSAGES[language][key], `${language} ${key}`).toBeTruthy();
    }
    expect(MESSAGES.de["settings.avalancheButton"]).toBe("Knopf „Lawinenbericht“ anzeigen");
  });
});
