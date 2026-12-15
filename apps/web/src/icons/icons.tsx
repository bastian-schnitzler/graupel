// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/** Inline SVG icons (no icon library, DEC-025). Decorative: the control carries the accessible name. */
import { useId, type ReactNode, type SVGProps } from "react";

type IconProps = Omit<SVGProps<SVGSVGElement>, "children">;

function Icon({ children, ...props }: IconProps & { children: ReactNode }) {
  return (
    <svg
      className="icon"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

export function GlobeIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z" />
    </Icon>
  );
}

export function SettingsIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
      <circle cx="16" cy="6" r="2" />
      <circle cx="10" cy="12" r="2" />
      <circle cx="18" cy="18" r="2" />
    </Icon>
  );
}

export function InfoIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6" />
      <path d="M12 7.5v.01" />
    </Icon>
  );
}

/** Two opposite arrows: switch a model for another (REQ-933). */
export function SwapIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 8h14l-4-4" />
      <path d="M20 16H6l4 4" />
    </Icon>
  );
}

export function DownloadIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 4v11" />
      <path d="M7 10l5 5 5-5" />
      <path d="M5 20h14" />
    </Icon>
  );
}

/** Arrow up out of a tray: load a file (REQ-469). */
export function UploadIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 15V4" />
      <path d="M7 9l5-5 5 5" />
      <path d="M5 20h14" />
    </Icon>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Icon>
  );
}

export function TrashIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
    </Icon>
  );
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6 9l6 6 6-6" />
    </Icon>
  );
}

export function ChevronRightIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M9 6l6 6-6 6" />
    </Icon>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 5v14M5 12h14" />
    </Icon>
  );
}

/** A check mark: the entry shown in the history (REQ-782). */
export function CheckIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </Icon>
  );
}

/** A clock: the history of the installed app (REQ-684). */
export function ClockIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </Icon>
  );
}

/** Three lines: the menu in the phone's footer (REQ-575). */
export function MenuIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </Icon>
  );
}

export function MapIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14" />
    </Icon>
  );
}

/** Avalanche (REQ-922): a slope with snow breaking off and tumbling down; also in the place row (`LocationPicker/Icon`). */
export const AVALANCHE_PATH =
  "M2 21h20M2 21L9.5 4.5l4.5 8M14.4 12.5a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0M17 16.5a2 2 0 1 0 4 0a2 2 0 1 0-4 0" +
  "M13.1 17.5a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0-2.8 0";

export function AvalancheIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d={AVALANCHE_PATH} />
    </Icon>
  );
}

/** Two sheets: copy (REQ-461). */
export function CopyIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
    </Icon>
  );
}

/**
 * Circular arrow: load the forecast anew (REQ-637). Its circle's centre is the view box's (12, 12). The group
 * `icon__turn` is what turns while the forecast loads (REQ-737, REQ-860): inside the picture, about that centre, so the
 * symbol turns on the spot wherever the browser rounds the picture's place to its pixels (DaySlider.css).
 */
export function RefreshIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <g className="icon__turn">
        <path d="M20 12a8 8 0 1 1-2.34-5.66L20 9" />
        <path d="M20 4v5h-5" />
      </g>
    </Icon>
  );
}

/**
 * Chain link with a cross over its lower right corner: reset the models to the automatic chain (REQ-959, REQ-974).
 * A mask cuts a circle out of the link around the cross, so the cross stands clear on every background without a
 * visible disc.
 */
export function ResetIcon(props: IconProps) {
  const maskId = `reset-icon-cut-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  return (
    <Icon strokeWidth="1.8" {...props}>
      <defs>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <rect x="0" y="0" width="24" height="24" fill="white" />
          <circle cx="19.5" cy="19.5" r="4.5" fill="black" />
        </mask>
      </defs>
      <g className="icon__link" mask={`url(#${maskId})`}>
        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
      </g>
      <path className="icon__cross" d="M17.3 17.3l4.4 4.4M21.7 17.3l-4.4 4.4" strokeWidth="2.2" />
    </Icon>
  );
}

/** Picture with an arrow down: save the picture (REQ-461). */
export function SaveImageIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M13 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-6" />
      <path d="M3 17l5-5 4 4 2-2 7 7" />
      <path d="M18 3v7M15 7l3 3 3-3" />
    </Icon>
  );
}

/** Share (REQ-680): an arrow up out of an open box, as the share sheet of the phone shows it. */
export function ShareIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3v12" />
      <path d="M8 7l4-4 4 4" />
      <path d="M8 10H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-2" />
    </Icon>
  );
}
