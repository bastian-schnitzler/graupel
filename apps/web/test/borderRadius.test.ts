// SPDX-FileCopyrightText: 2026 Bastian Schnitzler
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * One rounding from one place (REQ-953): the website's corner radii come from the tokens in styles/tokens.css
 * (`--radius-sm` for every control, `--radius-md` for larger surfaces). Outside tokens.css no style sheet sets a fixed
 * value for `border-radius` or one of its longhands; allowed are 0, 50 % (round buttons), 999px (pills) and values
 * built from the tokens (`var(…)`, or `calc`, `min`, `max`, `clamp` with a `var(…)` inside).
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const WEB_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC_DIR = join(WEB_DIR, "src");
const TOKENS = join(SRC_DIR, "styles/tokens.css");

/** The CSS files below `src`, recursively. */
function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return cssFiles(path);
    return entry.name.endsWith(".css") ? [path] : [];
  });
}

/** The values of every `border-radius` and `border-…-radius` declaration of a style sheet, without comments. */
function radiusValues(css: string): string[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...source.matchAll(/(?:^|[;{\s])(border(?:-[a-z]+)*-radius)\s*:\s*([^;{}]+)/g)].map((match) =>
    match[2]!.replace(/!important/, "").trim(),
  );
}

/** The parts of a value separated by spaces or "/" outside parentheses. */
function parts(value: string): string[] {
  const found: string[] = [];
  let depth = 0;
  let part = "";
  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (depth === 0 && (/\s/.test(char) || char === "/")) {
      if (part) found.push(part);
      part = "";
    } else {
      part += char;
    }
  }
  if (part) found.push(part);
  return found;
}

/** Whether a radius part is allowed outside tokens.css (REQ-953). */
function allowed(part: string): boolean {
  if (/^(0|50%|999px)$/.test(part)) return true;
  return /^(var|calc|min|max|clamp)\(/.test(part) && part.includes("var(--");
}

/** The declarations of a value with a fixed part, as "value". */
const fixed = (css: string) => radiusValues(css).filter((value) => !parts(value).every(allowed));

describe("corner radii from the tokens only (REQ-953)", () => {
  it("finds fixed values and lets tokens, 0, 50 % and 999px pass", () => {
    const css = `
      .a { border-radius: 8px; }
      /* .b { border-radius: 3px; } */
      .c { border-radius: 0 var(--radius-md) var(--radius-md) 0; }
      .d { border-start-end-radius: 0.25rem !important; color: red }
      .e { border-radius: 50%; } .f { border-radius: 999px; } .g{border-radius:0 !important}
      .h { border-radius: calc(var(--radius-md) - var(--space-1)); }
      .i { border-radius: calc(8px - 4px); }
      .j { border-radius: var(--radius-sm) / 2px; }
      .k { border-top-left-radius: max(0px, calc(var(--radius-md) - 2px)); }
    `;
    expect(radiusValues(css)).toHaveLength(10);
    expect(fixed(css)).toEqual(["8px", "0.25rem", "calc(8px - 4px)", "var(--radius-sm) / 2px"]);
  });

  it("no style sheet of the website outside tokens.css sets a fixed border radius", () => {
    const files = cssFiles(SRC_DIR).filter((file) => file !== TOKENS);
    expect(files.length).toBeGreaterThan(20);
    const found = files.flatMap((file) =>
      fixed(readFileSync(file, "utf8")).map((value) => `${relative(WEB_DIR, file)}: ${value}`),
    );
    expect(found).toEqual([]);
    // The page itself has no style of its own with a radius.
    expect(readFileSync(join(WEB_DIR, "index.html"), "utf8")).not.toMatch(/radius/i);
  });

  it("the two radii are set once, in tokens.css: 4 px for controls, 8 px for larger surfaces", () => {
    const tokens = readFileSync(TOKENS, "utf8");
    expect(tokens).toMatch(/--radius-sm:\s*0\.25rem;/);
    expect(tokens).toMatch(/--radius-md:\s*0\.5rem;/);
    for (const file of cssFiles(SRC_DIR).filter((path) => path !== TOKENS)) {
      expect(readFileSync(file, "utf8"), relative(WEB_DIR, file)).not.toMatch(/--radius-(sm|md)\s*:/);
    }
  });
});
