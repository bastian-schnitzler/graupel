// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * REQ-955: on a PC and a tablet the first load without a forecast shows neither the day slider nor the meteogram until
 * it has ended; meanwhile the place row says "Loading forecast…". The tests have no network (setup.ts: a request stays
 * pending), so a whole page would stay at its first load. Tests of the whole page that look at those regions let every
 * request fail at once instead (400, which the client does not retry) and wait until the first load has ended with
 * "Try again": then both regions stand. `vi.unstubAllGlobals()` brings the pending requests back.
 */
import { act, screen } from "@testing-library/react";
import { vi } from "vitest";
import { resetModelData } from "../src/services/modelData.ts";

/**
 * Answers every request with 400 at once. Forgets the model regions first: an earlier test's fetch of them may still
 * be pending, and the page would wait for it.
 */
export function failRequests(): void {
  resetModelData();
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(JSON.stringify({ error: true, reason: "No network in the tests" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      }),
  );
}

/** Waits until the first load has ended (with the error of `failRequests`) and the page shows all its regions. */
export async function firstLoadEnded(): Promise<void> {
  await screen.findByTestId("forecast-error");
  await act(async () => {});
}
