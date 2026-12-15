// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The avalanche bulletin of a micro-region for today or tomorrow (REQ-921, DEC-192): the EAWS collects the bulletins of
 * every warning service in one format (CAAMLv6) at `static.avalanche.report/eaws_bulletins/<day>/<day>-<service>.json`,
 * open to every page (CORS). The part of the bulletin whose regions hold the micro-region is the warning region of
 * that day; services group their micro-regions anew each day.
 *
 * Tomorrow counts as soon as the file of tomorrow has a part with the micro-region valid for tomorrow; else today.
 * A part's day is the day its validity ends on (local time of the Alps, the end itself excluded): the Euregio's end at
 * 17:00, AINEVA's and Meteomont's at midnight. The file of a day may still hold the bulletin of the day before (seen at
 * Météo-France) or both days (Meteomont), so the validity counts, not the file's date. The requests carry only day and
 * service, never the place.
 *
 * Without a bulletin for today or tomorrow the last one that held for the micro-region counts (REQ-944): first the
 * expired parts in the files of tomorrow and today (the EAWS keeps a service's last bulletin there, as Météo-France's on
 * 2 December 2026), then the files of the days before, one at a time and backwards, down to the season's start on
 * 1 October; never a file before it.
 *
 * A place within 500 m of another micro-region (REQ-947) takes, among them, the one with the highest danger level of
 * the day shown (`findReportAround`); the files of each region's service are read for that, each once.
 */
import type { MicroRegion } from "./regions.ts";

export const BULLETIN_BASE_URL = "https://static.avalanche.report/eaws_bulletins";

/** Time zone of the days of the bulletins: all six countries share Central European Time. */
export const BULLETIN_TIME_ZONE = "Europe/Zurich";

export function bulletinUrl(day: string, service: string): string {
  return `${BULLETIN_BASE_URL}/${day}/${day}-${service}.json`;
}

/** The day (YYYY-MM-DD) in the bulletins' time zone of an instant. */
export function localDay(time: number): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BULLETIN_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(time));
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** The day after `day` (YYYY-MM-DD). */
export function nextDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, date + 1)).toISOString().slice(0, 10);
}

/** The day before `day` (YYYY-MM-DD). */
export function previousDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, date - 1)).toISOString().slice(0, 10);
}

/** First day of the avalanche season `day` lies in: the last 1 October up to `day` (REQ-944). */
export function seasonStart(day: string): string {
  const [year, month] = day.split("-").map(Number) as [number, number];
  return `${month >= 10 ? year : year - 1}-10-01`;
}

/** Offset in ms of the bulletins' time zone from UTC at an instant. */
function zoneOffset(time: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: BULLETIN_TIME_ZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(new Date(time));
  const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value ?? 0);
  return Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second")) - time;
}

/** An instant of a bulletin; a time without offset (Livigno) is local time of the bulletins' zone. */
export function parseBulletinTime(text: string): number {
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(text)) return Date.parse(text);
  const asUtc = Date.parse(`${text}Z`);
  return asUtc - zoneOffset(asUtc - zoneOffset(asUtc));
}

/** The day a part of a bulletin is for: the local day its validity ends on, the end itself excluded. */
export function bulletinDay(endTime: string): string {
  return localDay(parseBulletinTime(endTime) - 1_000);
}

/** The part of a bulletin with the micro-region, as the button needs it (REQ-922). */
export interface AvalancheBulletin {
  /** `bulletinID` (missing at Meteomont and Livigno). */
  id?: string;
  /** The day it is for (YYYY-MM-DD). */
  day: string;
  validFrom: string;
  validUntil: string;
  publicationTime?: string;
  /** The micro-regions of this part: the warning region of the day. */
  regionIds: string[];
  /** Name of the micro-region in the bulletin, if given. */
  regionName?: string;
  provider?: { name?: string; website?: string };
  /**
   * The highest danger level of the micro-region on that day, 1 (low) to 5 (very high), over all elevations and times
   * of day and all parts with it (REQ-947); missing without a rated level (no snow, no rating, none given).
   */
  dangerLevel?: number;
}

/** The bulletin of a micro-region for today or tomorrow, else the last one that held for it (REQ-944). */
export interface AvalancheReport {
  region: MicroRegion;
  /** Whether it is tomorrow's bulletin (published) instead of today's. */
  tomorrow: boolean;
  /** Whether it is the last bulletin, no longer valid: neither today nor tomorrow has one (REQ-944). */
  last?: boolean;
  bulletin: AvalancheBulletin;
}

interface CaamlBulletin {
  bulletinID?: unknown;
  publicationTime?: unknown;
  validTime?: { startTime?: unknown; endTime?: unknown };
  regions?: { regionID?: unknown; name?: unknown }[];
  source?: { provider?: { name?: unknown; website?: unknown } };
  dangerRatings?: { mainValue?: unknown }[];
}

const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

/** The danger levels of CAAMLv6 (`mainValue`); `no_snow` and `no_rating` have none. */
const DANGER_LEVELS: Readonly<Record<string, number>> = { low: 1, moderate: 2, considerable: 3, high: 4, very_high: 5 };

/** The highest danger level of a part over its ratings (elevations, times of day), or undefined. */
function highestLevel(ratings: unknown): number | undefined {
  if (!Array.isArray(ratings)) return undefined;
  let highest: number | undefined;
  for (const rating of ratings as { mainValue?: unknown }[]) {
    const level = typeof rating?.mainValue === "string" ? DANGER_LEVELS[rating.mainValue] : undefined;
    if (level !== undefined && (highest === undefined || level > highest)) highest = level;
  }
  return highest;
}

/** The parts of a CAAMLv6 document with the micro-region and a readable validity, in the document's order. */
function bulletinsWith(document: unknown, regionId: string): AvalancheBulletin[] {
  const bulletins = (document as { bulletins?: unknown } | null)?.bulletins;
  if (!Array.isArray(bulletins)) return [];
  const found: AvalancheBulletin[] = [];
  for (const raw of bulletins as CaamlBulletin[]) {
    const validFrom = text(raw?.validTime?.startTime);
    const validUntil = text(raw?.validTime?.endTime);
    if (!validFrom || !validUntil || !Array.isArray(raw.regions)) continue;
    const region = raw.regions.find((entry) => entry?.regionID === regionId);
    if (!region || Number.isNaN(parseBulletinTime(validUntil))) continue;
    const id = text(raw.bulletinID);
    const publicationTime = text(raw.publicationTime);
    const regionName = text(region.name);
    const name = text(raw.source?.provider?.name);
    const website = text(raw.source?.provider?.website);
    const dangerLevel = highestLevel(raw.dangerRatings);
    found.push({
      ...(id ? { id } : {}),
      day: bulletinDay(validUntil),
      validFrom,
      validUntil,
      ...(publicationTime ? { publicationTime } : {}),
      regionIds: raw.regions.map((entry) => entry?.regionID).filter((entry): entry is string => typeof entry === "string"),
      ...(regionName ? { regionName } : {}),
      ...(name || website ? { provider: { ...(name ? { name } : {}), ...(website ? { website } : {}) } } : {}),
      ...(dangerLevel !== undefined ? { dangerLevel } : {}),
    });
  }
  return found;
}

/**
 * The part of a CAAMLv6 document with the micro-region that is for `day`, or null; its danger level is the highest of
 * all parts with the micro-region for that day (a service may split a day into parts, REQ-947).
 */
export function findBulletin(document: unknown, regionId: string, day: string): AvalancheBulletin | null {
  const parts = bulletinsWith(document, regionId).filter((bulletin) => bulletin.day === day);
  const [first] = parts;
  if (!first) return null;
  const levels = parts.map((part) => part.dangerLevel).filter((level): level is number => level !== undefined);
  return levels.length > 0 ? { ...first, dangerLevel: Math.max(...levels) } : first;
}

/**
 * The part of a CAAMLv6 document with the micro-region whose validity ended last among those for a day before
 * `before`, or null (REQ-944).
 */
export function findLastBulletin(document: unknown, regionId: string, before: string): AvalancheBulletin | null {
  let last: AvalancheBulletin | null = null;
  for (const bulletin of bulletinsWith(document, regionId)) {
    if (bulletin.day >= before) continue;
    if (!last || parseBulletinTime(bulletin.validUntil) > parseBulletinTime(last.validUntil)) last = bulletin;
  }
  return last;
}

/** Fetches a bulletin file; `null` when there is none for that day (404: the season has not begun, nothing issued). */
export type BulletinFetcher = (url: string, signal?: AbortSignal) => Promise<unknown>;

export const fetchBulletinFile: BulletinFetcher = async (url, signal) => {
  // Low priority (the weather goes first); revalidated each time, so a bulletin published meanwhile is seen.
  const response = await fetch(url, { signal, cache: "no-cache", credentials: "omit", priority: "low" } as RequestInit);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Loading the avalanche bulletin failed (${response.status})`);
  return (await response.json()) as unknown;
};

/** The later-ending of two bulletins. */
function laterOf(a: AvalancheBulletin | null, b: AvalancheBulletin | null): AvalancheBulletin | null {
  if (!a || !b) return a ?? b;
  return parseBulletinTime(b.validUntil) > parseBulletinTime(a.validUntil) ? b : a;
}

function stopIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw signal.reason ?? new Error("The avalanche report lookup was aborted");
}

/** The fetcher, asking for each file once (a lookup reads tomorrow's and today's file of a service more than once). */
function onceEach(fetchFile: BulletinFetcher): BulletinFetcher {
  const files = new Map<string, Promise<unknown>>();
  return (url, signal) => {
    let file = files.get(url);
    if (!file) {
      file = fetchFile(url, signal);
      files.set(url, file);
    }
    return file;
  };
}

/** The micro-region's part for `day` (today or tomorrow): from tomorrow's file, else, for today, from today's. */
async function bulletinOfDay(
  region: MicroRegion,
  day: string,
  today: string,
  fetchFile: BulletinFetcher,
  signal?: AbortSignal,
): Promise<AvalancheBulletin | null> {
  const later = await fetchFile(bulletinUrl(nextDay(today), region.service), signal);
  const found = findBulletin(later, region.id, day);
  if (found || day !== today) return found;
  return findBulletin(await fetchFile(bulletinUrl(today, region.service), signal), region.id, today);
}

/** Tomorrow's bulletin of the micro-region if out, else today's (REQ-921); null without either. */
async function currentReport(
  region: MicroRegion,
  today: string,
  fetchFile: BulletinFetcher,
  signal?: AbortSignal,
): Promise<AvalancheReport | null> {
  const tomorrow = nextDay(today);
  const ahead = await bulletinOfDay(region, tomorrow, today, fetchFile, signal);
  if (ahead) return { region, tomorrow: true, bulletin: ahead };
  const current = await bulletinOfDay(region, today, today, fetchFile, signal);
  return current ? { region, tomorrow: false, bulletin: current } : null;
}

/** Danger level of a report for the choice at a border; a bulletin without a rated level counts lowest. */
const levelOf = (report: AvalancheReport) => report.bulletin.dangerLevel ?? 0;

/**
 * The bulletin of the micro-region: tomorrow's if its file has a part for tomorrow, else today's (from tomorrow's file,
 * which may still hold it, or from today's). Without either the last one that held for the micro-region (`last`,
 * REQ-944): from the files of tomorrow and today, else from the files of the days before, one request at a time, back
 * to 1 October. `null` when the season has had no bulletin for it yet.
 */
export async function findReport(
  region: MicroRegion,
  now: number,
  fetchFile: BulletinFetcher = fetchBulletinFile,
  signal?: AbortSignal,
): Promise<AvalancheReport | null> {
  const fetchOnce = onceEach(fetchFile);
  const today = localDay(now);
  const tomorrow = nextDay(today);
  const current = await currentReport(region, today, fetchOnce, signal);
  if (current) return current;
  const later = await fetchOnce(bulletinUrl(tomorrow, region.service), signal);
  const todays = await fetchOnce(bulletinUrl(today, region.service), signal);

  const expired = laterOf(findLastBulletin(later, region.id, today), findLastBulletin(todays, region.id, today));
  if (expired) return { region, tomorrow: false, last: true, bulletin: expired };
  const start = seasonStart(today);
  for (let day = previousDay(today); day >= start; day = previousDay(day)) {
    stopIfAborted(signal);
    const found = findLastBulletin(await fetchFile(bulletinUrl(day, region.service), signal), region.id, today);
    if (found) return { region, tomorrow: false, last: true, bulletin: found };
  }
  return null;
}

/**
 * The report of a place near a border (REQ-947): `regions` is the place's micro-region first, then the others within
 * 500 m (`RegionLookup.around`). The day shown is that of the place's region (tomorrow once out, else today); among the
 * regions with a bulletin for that day the one with the highest danger level counts, the place's own on a tie. Without
 * a current bulletin of its own, the neighbours' current bulletins count (of the latest day among them). Without any,
 * the last bulletin of the place's region (`findReport`). Each file is asked for once; a single region asks exactly
 * what `findReport` asks.
 */
export async function findReportAround(
  regions: readonly MicroRegion[],
  now: number,
  fetchFile: BulletinFetcher = fetchBulletinFile,
  signal?: AbortSignal,
): Promise<AvalancheReport | null> {
  const [own, ...others] = regions;
  if (!own) return null;
  if (others.length === 0) return findReport(own, now, fetchFile, signal);
  const fetchOnce = onceEach(fetchFile);
  const today = localDay(now);
  const ownReport = await currentReport(own, today, fetchOnce, signal);
  const candidates: AvalancheReport[] = [];
  if (ownReport) {
    candidates.push(ownReport);
    for (const region of others) {
      stopIfAborted(signal);
      const bulletin = await bulletinOfDay(region, ownReport.bulletin.day, today, fetchOnce, signal);
      if (bulletin) candidates.push({ region, tomorrow: ownReport.tomorrow, bulletin });
    }
  } else {
    const reports: AvalancheReport[] = [];
    for (const region of others) {
      stopIfAborted(signal);
      const report = await currentReport(region, today, fetchOnce, signal);
      if (report) reports.push(report);
    }
    const latest = reports.reduce((day, report) => (report.bulletin.day > day ? report.bulletin.day : day), "");
    candidates.push(...reports.filter((report) => report.bulletin.day === latest));
  }
  if (candidates.length === 0) return findReport(own, now, fetchOnce, signal);
  // The first of the highest: the place's own region, else the nearest neighbour.
  return candidates.reduce((best, report) => (levelOf(report) > levelOf(best) ? report : best));
}
