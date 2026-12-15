// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Requests to Open-Meteo as they go out (REQ-921): the avalanche report waits for the first one of a newly chosen
 * place, so that the weather is always asked first. The forecast loader reports each request with the place's key
 * (`placeKey`).
 */

const listeners = new Set<(point: string) => void>();

/** A request to Open-Meteo for the place with this key is going out. */
export function noteWeatherRequest(point: string): void {
  for (const listener of [...listeners]) listener(point);
}

/** Calls `listener` with the place's key for each request that goes out; returns the unsubscribe. */
export function onWeatherRequest(listener: (point: string) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
