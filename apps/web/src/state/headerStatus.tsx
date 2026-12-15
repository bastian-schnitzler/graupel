// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Slot in the free room of the place row of a PC and a tablet (REQ-940, REQ-955): the meteogram panel renders the
 * page's loading display, "Loading forecast…" with the turning refresh symbol (`useLoadingIndicator`), into it (a
 * portal), between the search controls and the buttons on the right. The place row registers the element (only on a
 * PC and a tablet), the panel reads it.
 */
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

interface HeaderStatusSlot {
  element: HTMLElement | null;
  setElement: (element: HTMLElement | null) => void;
}

const HeaderStatusContext = createContext<HeaderStatusSlot | null>(null);

export function HeaderStatusProvider({ children }: { children: ReactNode }) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const value = useMemo(() => ({ element, setElement }), [element]);
  return <HeaderStatusContext.Provider value={value}>{children}</HeaderStatusContext.Provider>;
}

/** The slot's element, or null without a provider or while the place row has none (phone). */
export function useHeaderStatusSlot(): HTMLElement | null {
  return useContext(HeaderStatusContext)?.element ?? null;
}

/** Callback ref for the place row's slot element; does nothing without a provider. */
export function useHeaderStatusRef(): (element: HTMLElement | null) => void {
  return useContext(HeaderStatusContext)?.setElement ?? noop;
}

function noop() {}
