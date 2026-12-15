// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * No page zoom on a phone held upright (REQ-919): the viewport's meta tag with `maximum-scale=1, user-scalable=no` and
 * the root element's attribute only there, on tablets, desktops and a phone in landscape the meta tag of index.html;
 * Safari's zoom gestures held back only while locked; the CSS takes `pinch-zoom` out of the page's touch actions.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LOCKED_VIEWPORT_CONTENT,
  NO_PAGE_ZOOM_ATTRIBUTE,
  VIEWPORT_CONTENT,
  initPageZoom,
  isPageZoomLocked,
  viewportContent,
} from "../src/state/pageZoom.ts";

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
/** CSS of `file` (relative to src/) without its comments. */
const css = (file: string) => readFileSync(join(APP_DIR, "src", file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

interface Device {
  /** Coarse (touch) pointer. */
  coarse: boolean;
  /** The screen's sides, as the browser tells them. */
  screen: { width: number; height: number };
  /** The page's size. */
  page: { width: number; height: number };
}

const IPHONE_UPRIGHT: Device = { coarse: true, screen: { width: 390, height: 844 }, page: { width: 390, height: 844 } };
const IPHONE_TURNED: Device = { coarse: true, screen: { width: 844, height: 390 }, page: { width: 844, height: 390 } };
const IPAD_UPRIGHT: Device = { coarse: true, screen: { width: 834, height: 1194 }, page: { width: 834, height: 1194 } };
const IPAD_TURNED: Device = { coarse: true, screen: { width: 1194, height: 834 }, page: { width: 1194, height: 834 } };
const DESKTOP: Device = { coarse: false, screen: { width: 1920, height: 1080 }, page: { width: 1280, height: 800 } };
const NARROW_DESKTOP: Device = { coarse: false, screen: { width: 1920, height: 1080 }, page: { width: 390, height: 800 } };

/** Listeners of the media queries, called on a turn as a browser does. */
let queryListeners: Array<() => void> = [];

/** Lets the page look like `device`: pointer and orientation queries, screen and page size. */
function become(device: Device) {
  const landscape = device.page.width > device.page.height;
  const matches = (query: string) => {
    if (query === "(pointer: coarse)") return device.coarse;
    if (query === "(orientation: landscape)") return landscape;
    if (query.includes("max-height: 500px")) return landscape && device.coarse && device.page.height <= 500;
    return false;
  };
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return matches(query);
    },
    media: query,
    addEventListener: (_type: string, listener: () => void) => queryListeners.push(listener),
    removeEventListener: (_type: string, listener: () => void) => {
      queryListeners = queryListeners.filter((item) => item !== listener);
    },
  }));
  vi.stubGlobal("screen", device.screen);
  Object.defineProperty(window, "innerWidth", { configurable: true, value: device.page.width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: device.page.height });
}

/** Turns the page into `device` and tells it as a browser would (the queries' change and `resize`). */
function turn(device: Device) {
  // The page's own matchMedia reads `device` from now on; the listeners it holds were made with the stub before.
  const listeners = queryListeners;
  become(device);
  queryListeners = listeners;
  for (const listener of [...queryListeners]) listener();
  window.dispatchEvent(new Event("resize"));
}

const meta = () => document.querySelector<HTMLMetaElement>('meta[name="viewport"]')!;
const root = () => document.documentElement;

/** Dispatches a cancelable event and tells whether something held it back. */
function heldBack(event: Event): boolean {
  document.body.dispatchEvent(event);
  return event.defaultPrevented;
}

/** A cancelable `touchmove` of `fingers` fingers (jsdom has no Touch: the list only needs its length). */
function touchMove(fingers: number): Event {
  const event = new Event("touchmove", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", { value: { length: fingers } });
  return event;
}

const innerWidth = window.innerWidth;
const innerHeight = window.innerHeight;
let stop: (() => void) | null = null;

beforeEach(() => {
  queryListeners = [];
  document.head.innerHTML = `<meta name="viewport" content="${VIEWPORT_CONTENT}">`;
});

afterEach(() => {
  stop?.();
  stop = null;
  vi.unstubAllGlobals();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: innerWidth });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: innerHeight });
  document.head.replaceChildren();
  document.body.replaceChildren();
});

describe("viewport meta tag (REQ-919)", () => {
  it("adds maximum-scale=1 and user-scalable=no to the meta tag of index.html, nothing else", () => {
    expect(viewportContent(false)).toBe(VIEWPORT_CONTENT);
    expect(viewportContent(true)).toBe(LOCKED_VIEWPORT_CONTENT);
    const parts = (content: string) => content.split(",").map((part) => part.trim());
    expect(parts(LOCKED_VIEWPORT_CONTENT).sort()).toEqual(
      [...parts(VIEWPORT_CONTENT), "maximum-scale=1", "user-scalable=no"].sort(),
    );
    // index.html starts with the unlocked tag (tablet, desktop), the same as VIEWPORT_CONTENT.
    const html = readFileSync(join(APP_DIR, "index.html"), "utf8");
    expect(html).toContain(`<meta name="viewport" content="${VIEWPORT_CONTENT}" />`);
  });

  it("phone held upright: maximum-scale=1, user-scalable=no and the root's attribute", () => {
    become(IPHONE_UPRIGHT);
    expect(isPageZoomLocked()).toBe(true);
    stop = initPageZoom();
    expect(meta().content).toBe(LOCKED_VIEWPORT_CONTENT);
    expect(meta().content).toContain("maximum-scale=1");
    expect(meta().content).toContain("user-scalable=no");
    expect(root().hasAttribute(NO_PAGE_ZOOM_ATTRIBUTE)).toBe(true);
  });

  it.each([
    ["tablet held upright", IPAD_UPRIGHT],
    ["tablet in landscape", IPAD_TURNED],
    ["desktop", DESKTOP],
    ["narrow desktop window", NARROW_DESKTOP],
    ["phone in landscape (the full-screen view holds the zoom back itself)", IPHONE_TURNED],
  ])("%s: the meta tag of index.html, without the limit", (_name, device) => {
    become(device);
    expect(isPageZoomLocked()).toBe(false);
    stop = initPageZoom();
    expect(meta().content).toBe(VIEWPORT_CONTENT);
    expect(meta().content).not.toContain("maximum-scale");
    expect(meta().content).not.toContain("user-scalable");
    expect(root().hasAttribute(NO_PAGE_ZOOM_ATTRIBUTE)).toBe(false);
  });

  it("follows the phone's turns: unlocked in landscape, locked again upright", () => {
    become(IPHONE_UPRIGHT);
    stop = initPageZoom();
    expect(meta().content).toBe(LOCKED_VIEWPORT_CONTENT);
    turn(IPHONE_TURNED);
    expect(meta().content).toBe(VIEWPORT_CONTENT);
    expect(root().hasAttribute(NO_PAGE_ZOOM_ATTRIBUTE)).toBe(false);
    turn(IPHONE_UPRIGHT);
    expect(meta().content).toBe(LOCKED_VIEWPORT_CONTENT);
    expect(root().hasAttribute(NO_PAGE_ZOOM_ATTRIBUTE)).toBe(true);
  });

  it("stays locked while the keyboard makes the upright page wider than high (REQ-628)", () => {
    become(IPHONE_UPRIGHT);
    document.body.innerHTML = '<input type="text">';
    stop = initPageZoom();
    document.querySelector("input")!.focus();
    // The keyboard leaves a page 390 px wide and 300 px high: landscape by the queries, still upright.
    turn({ coarse: true, screen: IPHONE_UPRIGHT.screen, page: { width: 390, height: 300 } });
    expect(meta().content).toBe(LOCKED_VIEWPORT_CONTENT);
  });

  it("makes the meta tag when the page has none, and gives the unlocked one back when stopped", () => {
    document.head.replaceChildren();
    become(IPHONE_UPRIGHT);
    stop = initPageZoom();
    expect(meta().content).toBe(LOCKED_VIEWPORT_CONTENT);
    stop();
    stop = null;
    expect(meta().content).toBe(VIEWPORT_CONTENT);
    expect(root().hasAttribute(NO_PAGE_ZOOM_ATTRIBUTE)).toBe(false);
    // Stopped, it no longer follows turns.
    turn(IPHONE_TURNED);
    turn(IPHONE_UPRIGHT);
    expect(meta().content).toBe(VIEWPORT_CONTENT);
  });
});

describe("Safari's zoom gestures (REQ-919)", () => {
  it("holds back gesturestart, gesturechange and moves of two fingers on a phone held upright; one finger scrolls", () => {
    become(IPHONE_UPRIGHT);
    stop = initPageZoom();
    expect(heldBack(new Event("gesturestart", { bubbles: true, cancelable: true }))).toBe(true);
    expect(heldBack(new Event("gesturechange", { bubbles: true, cancelable: true }))).toBe(true);
    expect(heldBack(touchMove(2))).toBe(true);
    expect(heldBack(touchMove(1))).toBe(false);
  });

  it.each([
    ["tablet", IPAD_UPRIGHT],
    ["desktop", DESKTOP],
    ["phone in landscape", IPHONE_TURNED],
  ])("%s: holds back nothing", (_name, device) => {
    become(device);
    stop = initPageZoom();
    expect(heldBack(new Event("gesturestart", { bubbles: true, cancelable: true }))).toBe(false);
    expect(heldBack(touchMove(2))).toBe(false);
  });

  it("lets go once the phone is turned to landscape", () => {
    become(IPHONE_UPRIGHT);
    stop = initPageZoom();
    turn(IPHONE_TURNED);
    expect(heldBack(new Event("gesturestart", { bubbles: true, cancelable: true }))).toBe(false);
    expect(heldBack(touchMove(2))).toBe(false);
  });
});

describe("touch actions while locked (REQ-919)", () => {
  it("takes pinch-zoom out of the page's touch actions", () => {
    expect(css("styles/global.css")).toMatch(
      /:root\[data-no-page-zoom\],\s*:root\[data-no-page-zoom\] body\s*\{\s*touch-action: pan-x pan-y;/,
    );
  });

  it("leaves the day slider's cards only scrolling up and down (REQ-490), pinch-zoom only without the lock", () => {
    const slider = css("regions/DaySlider/DaySlider.css");
    expect(slider).toMatch(
      /:root\[data-no-page-zoom\] \.day-card,\s*:root\[data-no-page-zoom\] \.day-slider__marker--whole \.day-slider__body\s*\{\s*touch-action: pan-y;/,
    );
    // Tablets and desktops keep it as before.
    expect(slider).toMatch(/\.day-card \{[^}]*touch-action: pan-y pinch-zoom;/);
  });

  it("takes pinch-zoom from the history slider's days", () => {
    expect(css("regions/History/HistorySlider.css")).toMatch(
      /:root\[data-no-page-zoom\] \.history-day\s*\{\s*touch-action: pan-x pan-y;/,
    );
  });
});
