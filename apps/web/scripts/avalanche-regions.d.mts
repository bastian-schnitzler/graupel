// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/** Types of avalanche-regions.mjs for the tests. */
export type Point = [number, number];
export type Ring = Point[];
export interface Geometry {
  type: string;
  coordinates: unknown;
}

export const OUT_DIR: string;
export const SERVICES: readonly string[];
export const SCALE: number;
export const REGION_TOLERANCE_M: Readonly<Record<string, number>> & { default: number };
export const REGION_MIN_AREA_M2: Readonly<Record<string, number>>;
export const OUTLINE_TOLERANCE_M: number;
export const OUTLINE_MIN_AREA_M2: number;
export const OUTLINE_MARGIN_M: number;
export function segmentDistance(p: Point, a: Point, b: Point): number;
export function simplifyRing(ring: Ring, toleranceM: number): Ring;
export function ringDeviation(original: Ring, simplified: Ring): number;
export function ringArea(ring: Ring): number;
export function encodeRing(ring: Ring): string;
export function decodeRing(encoded: string): Ring;
export function convexHull(points: Ring): Ring;
export function polygonsOf(geometry: Geometry | null | undefined): Ring[][];
export function simplifyPolygons(
  polygons: Ring[][],
  toleranceM: number,
  minAreaM2?: number,
): { polygons: string[][]; deviation: number };
export function boundsOf(polygons: string[][]): [number, number, number, number];
export function currentRegion(properties: { id?: unknown; start_date?: string | null; end_date?: string | null }, day: string): boolean;
export function serviceFile(
  service: string,
  collection: { features?: { properties: { id: string; start_date?: string | null; end_date?: string | null }; geometry: Geometry }[] },
  day: string,
): { file: { service: string; regions: { id: string; polygons: string[][] }[] }; deviation: number };
