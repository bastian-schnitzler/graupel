// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * No page zoom on a phone held upright (REQ-919): outside the full-screen view, which a phone shows only in landscape
 * (REQ-454, REQ-532), a pinch and a double tap zoom nothing, so every part of the page stays in view at once. Three
 * ways, one per browser:
 * - Chrome on Android: the viewport's meta tag gets `maximum-scale=1, user-scalable=no` (`LOCKED_VIEWPORT_CONTENT`).
 *   Changed while the page is zoomed in (turned back from landscape), Chrome clamps its zoom back to 1.
 * - Every browser with `touch-action`: the root element gets `NO_PAGE_ZOOM_ATTRIBUTE`, and global.css takes
 *   `pinch-zoom` (and the double tap's zoom) out of the page's touch actions; the day slider's cards (REQ-490) and the
 *   history slider's days keep only their panning.
 * - Safari on the iPhone, which ignores `user-scalable=no`: its `gesturestart` and `gesturechange` and every move of
 *   two fingers are held back (`preventDefault`). What zooms itself on two fingers still does: the map in the place
 *   picker (REQ-511) hears the moves on its own element first; the full-screen meteogram (REQ-563) is not upright.
 *
 * Tablets and desktops keep the browser's zoom, as does a phone in landscape (where the full-screen view holds the
 * browser's zoom back itself). The phone is told as everywhere else (`readDeviceClass`, deviceClass.ts), landscape by
 * `isPhoneLandscape` (phoneLandscape.ts): a page only lowered by the keyboard is still upright (REQ-628).
 */
import { COARSE_POINTER_QUERY, LANDSCAPE_QUERY, readDeviceClass } from "./deviceClass.ts";
import { PHONE_LANDSCAPE_QUERY, isPhoneLandscape } from "./phoneLandscape.ts";

/** The viewport's meta tag as index.html has it: the page reaches the screen's edges (REQ-618). */
export const VIEWPORT_CONTENT = "width=device-width, initial-scale=1.0, viewport-fit=cover";

/** The viewport's meta tag on a phone held upright (REQ-919): no zoom beyond the page's own scale. */
export const LOCKED_VIEWPORT_CONTENT =
  "width=device-width, initial-scale=1.0, maximum-scale=1, user-scalable=no, viewport-fit=cover";

/** Attribute of the root element while the page cannot be zoomed (global.css, DaySlider.css, HistorySlider.css). */
export const NO_PAGE_ZOOM_ATTRIBUTE = "data-no-page-zoom";

/** Content of the viewport's meta tag with the zoom `locked` or not. */
export function viewportContent(locked: boolean): string {
  return locked ? LOCKED_VIEWPORT_CONTENT : VIEWPORT_CONTENT;
}

/** Whether the page must not zoom right now: a phone, held upright (REQ-919). */
export function isPageZoomLocked(): boolean {
  return readDeviceClass() === "phone" && !isPhoneLandscape();
}

/** The viewport's meta tag, made if the page has none. */
function viewportMeta(doc: Document): HTMLMetaElement {
  const found = doc.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (found) return found;
  const meta = doc.createElement("meta");
  meta.name = "viewport";
  doc.head.append(meta);
  return meta;
}

let stop: (() => void) | null = null;

/**
 * Locks the page's zoom while a phone is held upright, from now on (REQ-919): sets the viewport's meta tag and the root
 * element's attribute now and again on every turn, resize, change of pointer and focus (a text field's keyboard), and
 * holds back Safari's zoom gestures while locked. A second call starts anew. Returns the function that stops it and
 * gives the page the meta tag of index.html back.
 */
export function initPageZoom(doc: Document = document): () => void {
  stop?.();
  const win = doc.defaultView;
  const root = doc.documentElement;
  const locked = () => root.hasAttribute(NO_PAGE_ZOOM_ATTRIBUTE);
  const set = (lock: boolean) => {
    if (locked() !== lock) root.toggleAttribute(NO_PAGE_ZOOM_ATTRIBUTE, lock);
    const meta = viewportMeta(doc);
    const content = viewportContent(lock);
    // Written only when it differs: each write makes the browser lay the page out anew.
    if (meta.getAttribute("content") !== content) meta.setAttribute("content", content);
  };
  const update = () => set(isPageZoomLocked());
  // Safari's own pinch (and the zoom it would start), only while locked.
  const onGesture = (event: Event) => {
    if (locked() && event.cancelable) event.preventDefault();
  };
  // Two fingers moving zoom Safari's page however the meta tag reads; one finger still scrolls.
  const onTouchMove = (event: TouchEvent) => {
    if (locked() && event.touches.length > 1 && event.cancelable) event.preventDefault();
  };

  const queries =
    win && typeof win.matchMedia === "function"
      ? [PHONE_LANDSCAPE_QUERY, COARSE_POINTER_QUERY, LANDSCAPE_QUERY].map((query) => win.matchMedia(query))
      : [];
  for (const query of queries) query.addEventListener?.("change", update);
  win?.addEventListener("resize", update);
  win?.addEventListener("orientationchange", update);
  doc.addEventListener("focusin", update);
  doc.addEventListener("focusout", update);
  doc.addEventListener("gesturestart", onGesture, { passive: false });
  doc.addEventListener("gesturechange", onGesture, { passive: false });
  doc.addEventListener("touchmove", onTouchMove, { passive: false });
  update();

  let stopped = false;
  const current = () => {
    if (stopped) return;
    stopped = true;
    for (const query of queries) query.removeEventListener?.("change", update);
    win?.removeEventListener("resize", update);
    win?.removeEventListener("orientationchange", update);
    doc.removeEventListener("focusin", update);
    doc.removeEventListener("focusout", update);
    doc.removeEventListener("gesturestart", onGesture);
    doc.removeEventListener("gesturechange", onGesture);
    doc.removeEventListener("touchmove", onTouchMove);
    set(false);
    if (stop === current) stop = null;
  };
  stop = current;
  return current;
}
