// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * No page zoom on a phone held upright (REQ-919): outside the full-screen view a pinch zooms nothing, so every part of
 * the page stays in view at once. Chrome on Android by the viewport's meta tag (`maximum-scale=1, user-scalable=no`)
 * and the page's touch actions without `pinch-zoom` (the day slider's cards included, REQ-490); Safari, which ignores
 * the meta tag, by holding back `gesturestart` and moves of two fingers. A double tap zooms nothing either. What zooms
 * itself on two fingers still does: the full-screen meteogram (REQ-563) and the map in the place picker (REQ-511);
 * scrolling up and down stays. Tablets and desktops keep the browser's zoom, as before.
 *
 * Chromium's touch input through CDP (`Input.dispatchTouchEvent`) zooms the page as a phone's pinch does: without the
 * lock the same pinch zooms it about fourfold. Safari's gesture events do not exist in Chromium; the test dispatches
 * them itself and checks they are held back.
 */
import { expect, test, type Locator, type Page, onlyIn, ownDevice } from "./fixtures.ts";
import { fakeForecast } from "./openMeteo.ts";
import { Finger } from "./touch.ts";

const APP = "http://localhost:4175/";
/** Fixed time: Wednesday, 28 October 2026, 11:00 UTC. */
const FIXED_NOW = Date.UTC(2026, 9, 28, 11);
/** The viewport's meta tag of index.html (tablet, desktop, phone in landscape). */
const UNLOCKED = "width=device-width, initial-scale=1.0, viewport-fit=cover";
/** The viewport's meta tag on a phone held upright (REQ-919). */
const LOCKED = "width=device-width, initial-scale=1.0, maximum-scale=1, user-scalable=no, viewport-fit=cover";
/** Same query as src/state/phoneLandscape.ts. */
const PHONE_LANDSCAPE = "(orientation: landscape) and (pointer: coarse) and (max-height: 500px)";
// 1×1 transparent PNG for map tiles.
const TILE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
/** Stand-in for the Maptoolkit style (as in map-switch.spec.ts): plain ground and the credits of the real one. */
const MAPTOOLKIT_STYLE = {
  version: 8,
  sources: {
    maptoolkit: {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
      attribution:
        '<a href="https://www.maptoolkit.com/">© Maptoolkit</a> ' +
        '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>',
    },
  },
  layers: [{ id: "ground", type: "background", paint: { "background-color": "#f6f4ef" } }],
};

test.use({ timezoneId: "UTC", locale: "en-GB" });

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.setFixedTime(FIXED_NOW);
  await page.route("https://api.open-meteo.com/v1/forecast**", (route) => fakeForecast(route, { now: FIXED_NOW }));
  await page.route("https://api.open-meteo.com/v1/elevation**", (route) =>
    route.fulfill({ json: { elevation: [1234] } }),
  );
  await page.route("https://*.tile.opentopomap.org/**", (route) =>
    route.fulfill({ body: TILE, contentType: "image/png" }),
  );
  await page.route(/maptoolkit\.(org|net)/, (route) =>
    route.request().url().endsWith("/hiking.json") ? route.fulfill({ json: MAPTOOLKIT_STYLE }) : route.abort(),
  );
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

const chart = (page: Page) => page.locator('[data-region="meteogram"] svg.meteogram-svg-integrated');
const fullscreen = (page: Page) => page.getByRole("dialog", { name: "Meteogram (full screen)" });
const viewportMeta = (page: Page) =>
  page.evaluate(() => document.querySelector('meta[name="viewport"]')?.getAttribute("content") ?? null);
const scale = (page: Page) => page.evaluate(() => window.visualViewport?.scale ?? 1);
/** Waits a few frames, in which the browser would have zoomed (or settled its zoom). */
const settle = (page: Page) =>
  page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 300)))),
  );

async function open(page: Page) {
  await page.goto(APP);
  await expect(chart(page)).toBeVisible();
}

/**
 * The page's parts a pinch is tried on: the header (on a phone the place row with the menu, which stands where the
 * desktop's header bar does), the day slider and the meteogram.
 */
function parts(page: Page, phone: boolean): Record<string, Locator> {
  return {
    header: page.locator(phone ? '[data-region="location"]' : '[data-region="header"]').first(),
    "day slider": page.locator('[data-region="day-slider"]'),
    meteogram: page.locator('[data-region="meteogram"]'),
  };
}

async function center(locator: Locator) {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Two fingers side by side at `at`, from `from` to `to` px from it: spreading (`to` > `from`) zooms in. */
async function pinch(page: Page, at: { x: number; y: number }, from: number, to: number) {
  const cdp = await page.context().newCDPSession(page);
  const points = (d: number) => [
    { x: Math.round(at.x - d), y: Math.round(at.y), id: 1 },
    { x: Math.round(at.x + d), y: Math.round(at.y), id: 2 },
  ];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(from) });
  for (let step = 1; step <= 10; step++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(from + ((to - from) * step) / 10) });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

/** Whether a pinch may zoom the page on `locator`: it and each ancestor allow it (touch-action intersects upwards). */
function allowsPinch(locator: Locator) {
  return locator.evaluate((element) => {
    for (let node: Element | null = element; node; node = node.parentElement) {
      const action = getComputedStyle(node).touchAction;
      if (action !== "auto" && action !== "manipulation" && !action.includes("pinch-zoom")) return false;
    }
    return true;
  });
}

/** Whether all of `locator` is inside what the screen shows (the visual viewport, which a zoom makes smaller). */
function shown(locator: Locator) {
  return locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const view = window.visualViewport!;
    return (
      box.width > 0 &&
      box.left >= view.offsetLeft - 1 &&
      box.top >= view.offsetTop - 1 &&
      box.right <= view.offsetLeft + view.width + 1 &&
      box.bottom <= view.offsetTop + view.height + 1
    );
  });
}

/** Dispatches Safari's pinch events and moves of one and two fingers on `locator`: which were held back. */
function safariGestures(locator: Locator) {
  return locator.evaluate((element) => {
    const gesture = (type: string) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      element.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const box = element.getBoundingClientRect();
    const touch = (identifier: number, dx: number) =>
      new Touch({ identifier, target: element, clientX: box.left + box.width / 2 + dx, clientY: box.top + 10 });
    const move = (touches: Touch[]) => {
      const event = new TouchEvent("touchmove", { bubbles: true, cancelable: true, touches, changedTouches: touches });
      element.dispatchEvent(event);
      return event.defaultPrevented;
    };
    return {
      gesturestart: gesture("gesturestart"),
      gesturechange: gesture("gesturechange"),
      twoFingers: move([touch(1, -40), touch(2, 40)]),
      oneFinger: move([touch(1, 0)]),
    };
  });
}

test.describe("phone held upright (REQ-919)", () => {
  onlyIn("phone", "the page's zoom is locked on a phone held upright only; tablets and desktops keep it");

  test("the viewport's meta tag forbids zooming; no part of the page allows pinch-zoom (REQ-919, REQ-490)", async ({
    page,
  }) => {
    await open(page);
    expect(await viewportMeta(page)).toBe(LOCKED);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).touchAction)).toBe("pan-x pan-y");
    for (const [name, part] of Object.entries(parts(page, true))) {
      expect(await allowsPinch(part), name).toBe(false);
    }
    expect(await allowsPinch(chart(page))).toBe(false);
    expect(await allowsPinch(page.locator('[data-region="footer"]'))).toBe(false);
    // The day slider's cards still scroll the page up and down and mark days sideways (REQ-490), without pinch-zoom.
    const cards = page.getByTestId("day-card");
    expect(await cards.nth(2).evaluate((element) => getComputedStyle(element).touchAction)).toBe("pan-y");
    expect(await allowsPinch(cards.nth(2))).toBe(false);
  });

  test("a pinch on the meteogram, the day slider or the header leaves the page at its scale, all parts in view (REQ-919)", async ({
    page,
  }) => {
    await open(page);
    const regions = parts(page, true);
    for (const [name, part] of Object.entries(regions)) {
      // Spread, then pinched together again.
      await pinch(page, await center(part), 30, 140);
      await settle(page);
      expect(await scale(page), `${name}: spread`).toBe(1);
      await pinch(page, await center(part), 140, 30);
      await settle(page);
      expect(await scale(page), `${name}: pinched`).toBe(1);
      // Every part still shown at once.
      for (const [other, region] of Object.entries(regions)) expect(await shown(region), `${name}: ${other}`).toBe(true);
    }
  });

  test("a double tap zooms nothing (REQ-919)", async ({ page }) => {
    await open(page);
    for (const locator of [chart(page), page.locator('[data-region="footer"]')]) {
      const { x, y } = await center(locator);
      await page.touchscreen.tap(x, y);
      await page.touchscreen.tap(x, y);
      await settle(page);
      expect(await scale(page)).toBe(1);
    }
  });

  test("Safari's way: gesturestart, gesturechange and moves of two fingers are held back, one finger is not (REQ-919)", async ({
    page,
  }) => {
    await open(page);
    for (const [name, part] of Object.entries(parts(page, true))) {
      expect(await safariGestures(part), name).toEqual({
        gesturestart: true,
        gesturechange: true,
        twoFingers: true,
        oneFinger: false,
      });
    }
  });

});

// A small phone with the model chains shown: the page is higher than the screen (as in meteogram-fullscreen.spec.ts),
// on the phone of the phone project it fits.
test.describe("small phone held upright (REQ-919)", () => {
  test.use({ viewport: { width: 320, height: 440 }, isMobile: true, hasTouch: true });
  ownDevice();

  test("one finger still scrolls the page up and down, which stays at its scale", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("graupel.showWeatherChain", "true");
      window.localStorage.setItem("graupel.showCloudChain", "true");
    });
    await open(page);
    expect(await viewportMeta(page)).toBe(LOCKED);
    const room = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    expect(room).toBeGreaterThan(60);
    // Up from the day slider, whose cards scroll the page up and down (REQ-490).
    const { x, y } = await center(page.getByTestId("day-card").nth(3));
    const finger = await Finger.down(page, x, y);
    await finger.move(0, -150, 12);
    await finger.up();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(40);
    expect(await scale(page)).toBe(1);
  });
});

test.describe("phone held upright: the map in the place picker still zooms with two fingers (REQ-919, REQ-511)", () => {
  onlyIn("phone", "the page's zoom is locked on a phone held upright only");

  for (const provider of ["opentopomap", "maptoolkit"] as const) {
    test(`${provider}: spreading two fingers zooms the map, not the page`, async ({ page }) => {
      await page.addInitScript((value) => window.localStorage.setItem("graupel.map", value), provider);
      await open(page);
      await page.getByRole("button", { name: "Map", exact: true }).tap();
      const dialog = page.getByRole("dialog", { name: "Map" });
      await expect(dialog).toHaveAttribute("data-provider", provider);
      const map = dialog.locator(`[data-map="${provider}"]`);
      await expect(map.locator(provider === "opentopomap" ? ".leaflet-map-pane" : "canvas")).toHaveCount(1);
      const marker = dialog.locator(provider === "opentopomap" ? "path.leaflet-interactive" : ".maplibregl-marker");
      await expect(marker).toBeVisible();
      await settle(page);
      // Two fingers spread around a point below the place's marker: zoomed in there, the marker moves away from it.
      const before = await center(marker);
      const at = { x: before.x, y: before.y + 120 };
      const distance = async () => {
        const point = await center(marker);
        return Math.hypot(point.x - at.x, point.y - at.y);
      };
      const start = await distance();
      await pinch(page, at, 40, 120);
      await expect.poll(distance).toBeGreaterThan(start * 1.5);
      expect(await scale(page)).toBe(1);
    });
  }
});

test.describe("tablet and desktop keep the browser's zoom (REQ-919)", () => {
  onlyIn(["tablet", "desktop"], "only a phone held upright locks the page's zoom; tablets and desktops stay as they were");

  test("the meta tag of index.html; the day slider's cards still allow pinch-zoom; no gesture held back", async ({
    page,
  }) => {
    await open(page);
    expect(await viewportMeta(page)).toBe(UNLOCKED);
    expect(await page.evaluate(() => document.documentElement.hasAttribute("data-no-page-zoom"))).toBe(false);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).touchAction)).toBe("auto");
    const cards = page.getByTestId("day-card");
    expect(await cards.nth(2).evaluate((element) => getComputedStyle(element).touchAction)).toBe("pan-y pinch-zoom");
    for (const [name, part] of Object.entries(parts(page, false))) {
      expect(await allowsPinch(part), name).toBe(true);
    }
    const header = page.locator('[data-region="header"]');
    const gestures = await safariGestures((await header.count()) ? header : page.locator('[data-region="day-slider"]'));
    expect(gestures).toEqual({ gesturestart: false, gesturechange: false, twoFingers: false, oneFinger: false });
  });

  test("tablet: a pinch on the page zooms it as before", async ({ page, deviceClass }) => {
    test.skip(deviceClass !== "tablet", "a desktop has no touch screen to pinch on");
    await open(page);
    await pinch(page, await center(page.locator('[data-region="day-slider"]')), 30, 140);
    await expect.poll(() => scale(page)).toBeGreaterThan(1.5);
  });
});

/** Turns the phone and waits until the page sees the turn (as in phone-fullscreen-system.spec.ts). */
async function turn(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size);
  const landscape = size.width > size.height;
  await expect
    .poll(() =>
      page.evaluate(
        (query) =>
          new Promise<boolean>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve(matchMedia(query).matches))),
          ),
        PHONE_LANDSCAPE,
      ),
    )
    .toBe(landscape);
  await settle(page);
}

test.describe("phone turned (REQ-919, REQ-563)", () => {
  const PORTRAIT = { width: 390, height: 844 };
  const LANDSCAPE = { width: 844, height: 390 };
  test.use({ viewport: PORTRAIT, isMobile: true, hasTouch: true });
  ownDevice();

  test("in landscape the lock is off and two fingers zoom the full-screen view's time axis; upright it is on again", async ({
    page,
  }) => {
    await open(page);
    expect(await viewportMeta(page)).toBe(LOCKED);
    await turn(page, LANDSCAPE);
    expect(await viewportMeta(page)).toBe(UNLOCKED);
    const big = fullscreen(page).locator('svg.meteogram-svg-integrated[data-render-mode="fullscreen"]');
    await expect(big).toBeVisible();
    const span = async () => {
      const [start, end] = await Promise.all([
        big.getAttribute("data-visible-start-time"),
        big.getAttribute("data-visible-end-time"),
      ]);
      return Date.parse(end!) - Date.parse(start!);
    };
    const before = await span();
    // Spreading the fingers to twice their distance about halves the time span (REQ-563); the page is not zoomed.
    await pinch(page, await center(big), 80, 160);
    await expect.poll(span).toBeLessThan(before * 0.6);
    expect(await scale(page)).toBe(1);

    await turn(page, PORTRAIT);
    await expect(fullscreen(page)).toHaveCount(0);
    expect(await viewportMeta(page)).toBe(LOCKED);
    await pinch(page, await center(chart(page)), 30, 140);
    await settle(page);
    expect(await scale(page)).toBe(1);
  });

  test("a page zoomed in landscape is back at its scale once upright (REQ-919)", async ({ page }) => {
    // The map open while turning keeps the full-screen view closed (REQ-645); closed in landscape, it leaves the page
    // there, which the browser zooms as on any other device.
    await open(page);
    await page.getByRole("button", { name: "Map", exact: true }).tap();
    const map = page.getByRole("dialog", { name: "Map" });
    await expect(map.locator(".leaflet-control-attribution")).toBeVisible();
    await turn(page, LANDSCAPE);
    await map.getByRole("button", { name: "Cancel" }).tap();
    await expect(map).toHaveCount(0);
    await settle(page);
    await expect(fullscreen(page)).toHaveCount(0);
    expect(await viewportMeta(page)).toBe(UNLOCKED);
    await pinch(page, { x: LANDSCAPE.width / 2, y: LANDSCAPE.height / 2 }, 30, 140);
    await expect.poll(() => scale(page)).toBeGreaterThan(1.5);

    // Upright the page's own scale again, every part in view.
    await turn(page, PORTRAIT);
    expect(await viewportMeta(page)).toBe(LOCKED);
    await expect.poll(() => scale(page)).toBe(1);
    for (const [name, part] of Object.entries(parts(page, true))) expect(await shown(part), name).toBe(true);
  });

  test("control: without the lock the turn alone would leave the page zoomed (REQ-919)", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Map", exact: true }).tap();
    const map = page.getByRole("dialog", { name: "Map" });
    await expect(map.locator(".leaflet-control-attribution")).toBeVisible();
    await turn(page, LANDSCAPE);
    await map.getByRole("button", { name: "Cancel" }).tap();
    await expect(map).toHaveCount(0);
    await settle(page);
    await pinch(page, { x: LANDSCAPE.width / 2, y: LANDSCAPE.height / 2 }, 30, 140);
    await expect.poll(() => scale(page)).toBeGreaterThan(1.5);
    const zoomed = await scale(page);
    // The meta tag kept as index.html has it, whatever the page writes: upright the page stays zoomed, so the test
    // above sees the lock reset the zoom, not the turn.
    await page.evaluate((unlocked) => {
      const meta = document.querySelector('meta[name="viewport"]')!;
      new MutationObserver(() => {
        if (meta.getAttribute("content") !== unlocked) meta.setAttribute("content", unlocked);
      }).observe(meta, { attributes: true });
    }, UNLOCKED);
    await turn(page, PORTRAIT);
    expect(await viewportMeta(page)).toBe(UNLOCKED);
    expect(await scale(page)).toBeCloseTo(zoomed, 1);
  });
});
