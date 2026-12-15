// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The avalanche report button (REQ-922): a link to the bulletin of the place's warning service for today or, once it
 * is out, tomorrow (REQ-921). On the desktop and the tablet it is an icon button in the place row behind the
 * favourites, on the phone an entry of the menu below the settings, between two dividers (DEC-193).
 *
 * It is a real link (target _blank, rel noopener) whose address is known before the click, so no browser blocks the
 * opening. While the lookup runs it stands there but cannot be clicked. Without a bulletin for today or tomorrow it
 * opens the last one that held for the micro-region, named with its day and service, e.g. "Letzter Lawinenbericht vom
 * 1.12. (Météo-France)" (REQ-944). It is not there at all outside every warning region, before the season's first
 * bulletin for the micro-region and after a failed lookup (REQ-944 instead of DEC-194).
 */
import type { ReactNode } from "react";
import { useI18n } from "../i18n/index.ts";
import { reportLink } from "./links.ts";
import { useAvalancheReport } from "./report.ts";
import "./AvalancheLink.css";

export type AvalancheLinkState =
  | { status: "loading"; label: string }
  | { status: "ready"; href: string; label: string; title: string };

/** Day and month of a bulletin's day (YYYY-MM-DD) in a locale, e.g. "1.12." in German. */
export function bulletinDate(day: string, locale: string): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "numeric", timeZone: "UTC" }).format(
    Date.UTC(year, month - 1, date),
  );
}

/** What the button shows: null while it is not there. */
export function useAvalancheLink(): AvalancheLinkState | null {
  const { t, language, locale } = useI18n();
  const state = useAvalancheReport();
  if (state.status === "loading") return { status: "loading", label: t("avalanche.link.loading") };
  if (state.status !== "ready") return null;
  const { report } = state;
  const link = reportLink(report, language);
  if (!link) return null;
  const label = report.last
    ? t("avalanche.link.last", { date: bulletinDate(report.bulletin.day, locale) })
    : t(report.tomorrow ? "avalanche.link.tomorrow" : "avalanche.link.today");
  return { status: "ready", href: link.href, label, title: t("avalanche.link.title", { label, provider: link.provider }) };
}

export interface AvalancheLinkProps {
  className: string;
  /** Content of the link: the icon, on the phone with the label. */
  children: (link: AvalancheLinkState) => ReactNode;
  /** With the label as text (phone menu): no accessible name of its own beside it. */
  labelled?: boolean;
  onClick?: () => void;
}

/** The link itself; nothing while there is no report. */
export function AvalancheLink({ className, children, labelled = false, onClick }: AvalancheLinkProps) {
  const link = useAvalancheLink();
  if (!link) return null;
  if (link.status === "loading") {
    return (
      <a
        className={`${className} avalanche-link avalanche-link--loading`}
        role="link"
        aria-disabled="true"
        aria-label={labelled ? undefined : link.label}
        title={link.label}
        data-testid="avalanche-link"
      >
        {children(link)}
      </a>
    );
  }
  return (
    <a
      className={`${className} avalanche-link`}
      href={link.href}
      target="_blank"
      rel="noopener"
      aria-label={labelled ? undefined : link.title}
      title={link.title}
      data-testid="avalanche-link"
      onClick={onClick}
    >
      {children(link)}
    </a>
  );
}
