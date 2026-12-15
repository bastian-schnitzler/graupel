// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The loading display of the page (REQ-955): the turning refresh symbol with "Loading forecast…", as plain text without
 * frame, background or shadow. On a PC and a tablet it stands in the middle of the place row's free room, between the
 * search controls and the buttons on the right (`HeaderStatus`, REQ-940); where that room is too narrow for the text
 * (a narrow tablet) only the symbol, the text staying the name screen readers read. In the full-screen view, which
 * has no header row, it lies over the chart below the row of the model headers, so it covers neither a header nor its
 * info button (`ChartStatus`, as REQ-938); without model headers at the top. It never moves the chart (REQ-497).
 */
import { useLayoutEffect, useRef, useState } from "react";
import { RefreshIcon } from "../../icons/index.ts";

/** Room (CSS px) between the lowest model header and the message below it. */
export const STATUS_GAP_PX = 4;

/** Box in viewport pixels, as `getBoundingClientRect` gives it. */
export interface StatusBox {
  top: number;
  bottom: number;
}

/**
 * Top (px) of the message below the model headers' row (REQ-938), relative to the top `originTop` (viewport px) of the
 * element it is placed in: STATUS_GAP_PX below the lowest header box. Null without a header box with a height; the
 * message then stays at the top.
 */
export function statusTop(headers: readonly StatusBox[], originTop: number, gap = STATUS_GAP_PX): number | null {
  let lowest = -Infinity;
  for (const box of headers) if (box.bottom - box.top > 0) lowest = Math.max(lowest, box.bottom);
  if (lowest === -Infinity) return null;
  return Math.round((lowest - originTop + gap) * 10) / 10;
}

/**
 * Whether the text needs more room than the slot gives it (REQ-955): `available` is the slot's width, `symbol` the room
 * of the symbol with its gap, `text` the text's width (CSS px). Unknown widths (0, no layout) count as fitting.
 */
export function statusTextFits(available: number, symbol: number, text: number): boolean {
  if (!(available > 0) || !(text > 0)) return true;
  return symbol + text <= available + 0.5;
}

/** Turning refresh symbol and text, as in the day slider's box (REQ-737) and the place field (REQ-751). */
function StatusContent({ text, compact = false }: { text: string; compact?: boolean }) {
  return (
    <>
      <RefreshIcon className="icon meteogram__status-icon" data-testid="loading-status-icon" />
      <span className={compact ? "meteogram__status-text visually-hidden" : "meteogram__status-text"}>{text}</span>
    </>
  );
}

/**
 * The display in the place row of a PC or a tablet (REQ-940, REQ-955): plain text without frame, background or shadow.
 * It measures whether its text fits the slot's room; if not, only the symbol shows and the text stays for screen
 * readers.
 */
export function HeaderStatus({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement | null>(null);
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const status = ref.current;
    const slot = status?.parentElement;
    if (!status || !slot) return;
    const measure = () => {
      const icon = status.querySelector(".meteogram__status-icon");
      const label = status.querySelector(".meteogram__status-text");
      if (!icon || !label) return;
      const style = getComputedStyle(status);
      const symbol =
        icon.getBoundingClientRect().width + (parseFloat(style.columnGap) || 0) + (parseFloat(style.paddingInlineStart) || 0);
      // The text's whole width, also while it is cut or hidden: it scrolls in its box (overflow hidden).
      const next = !statusTextFits(slot.getBoundingClientRect().width, symbol, label.scrollWidth);
      setCompact((current) => (current === next ? current : next));
    };
    measure();
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    resize?.observe(slot);
    window.addEventListener("resize", measure);
    return () => {
      resize?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [text]);
  return (
    <p
      ref={ref}
      className={`meteogram__status meteogram__status--header${compact ? " meteogram__status--compact" : ""}`}
      role="status"
      data-testid="forecast-loading"
      data-compact={compact ? "" : undefined}
    >
      <StatusContent text={text} compact={compact} />
    </p>
  );
}

/**
 * While the page is pulled down on a tablet (REQ-638, REQ-750), before the release: only the symbol in the middle of the
 * place row, appearing and turning with the pull (usePullToRefresh.ts sets `data-meteogram-pull` and
 * `--meteogram-pull-progress` on the root, MeteogramPanel.css). Released, the reload's display takes its place and
 * goes on turning there with the text (REQ-955).
 */
export function HeaderPullSymbol() {
  return (
    <span className="meteogram__status meteogram__status--pull" aria-hidden="true" data-testid="loading-status-pull">
      <RefreshIcon className="icon meteogram__status-icon" />
    </span>
  );
}

/**
 * The display over the chart of the full-screen view, below the model headers' row (REQ-938, REQ-940, REQ-955). Placed
 * in its parent, a positioned element that holds the chart: measured there when it appears, when the chart changes and
 * when the size changes. Without frame and shadow, on the card's background, so it stays legible over the day labels.
 */
export function ChartStatus({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement | null>(null);
  const [top, setTop] = useState<number | null>(null);
  useLayoutEffect(() => {
    // The parent is positioned (MeteogramPanel.css); a full-screen view is not shown yet when this runs, so its
    // `offsetParent` is still null.
    const status = ref.current;
    const origin = status?.parentElement;
    if (!status || !origin) return;
    const measure = () => {
      const headers = [...origin.querySelectorAll('[data-testid="model-header-shape"]')].map((shape) =>
        shape.getBoundingClientRect(),
      );
      const next = statusTop(headers, origin.getBoundingClientRect().top);
      setTop((current) => (current === next ? current : next));
    };
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    measure();
    // The chart draws its headers after it appeared (a full-screen view opened with the message) and anew on a new
    // size: measured again each time.
    const mutations = new MutationObserver((records) => {
      if (records.some((record) => !status.contains(record.target))) schedule();
    });
    mutations.observe(origin, { subtree: true, childList: true, attributes: true });
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    resize?.observe(origin);
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      mutations.disconnect();
      resize?.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, []);
  return (
    <p
      ref={ref}
      className="meteogram__status meteogram__status--overlay meteogram__status--plain"
      role="status"
      data-testid="forecast-loading"
      data-below-headers={top === null ? undefined : ""}
      style={top === null ? undefined : { top }}
    >
      <StatusContent text={text} />
    </p>
  );
}
