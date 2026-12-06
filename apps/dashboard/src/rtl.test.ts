import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Arabic flips the layout with dir="rtl": spacing and alignment must use logical utilities (ms-/me-, ps-/pe-,
// start-/end-, text-start, border-s, rounded-s…), never physical left/right ones.
const PHYSICAL =
  /(?<![\w-])(?:-?m[lr]|p[lr]|-?left|-?right|text-left|text-right|border-[lr]|rounded-[lr]|rounded-[tb][lr]|float-left|float-right|scroll-m[lr]|scroll-p[lr])(?:-[\w./[\]%]+)?(?![\w-])/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.(tsx|ts|css)$/.test(e.name) && !e.name.endsWith(".test.ts") && !e.name.endsWith(".test.tsx")
      ? [path]
      : [];
  });
}

describe("RTL", () => {
  it("uses only logical direction utilities in class names", () => {
    const offenders: string[] = [];
    for (const file of sources(join(import.meta.dirname))) {
      for (const match of readFileSync(file, "utf8").matchAll(
        /className=\{?[`"]([^`"]*)[`"]|cx\(([^)]*)\)|@apply ([^;]*);/g,
      )) {
        const classes = (match[1] ?? match[2] ?? match[3] ?? "").split(/[\s"',]+/);
        for (const c of classes) if (PHYSICAL.test(c.replace(/^[\w-]+:/, ""))) offenders.push(`${file}: ${c}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("detects physical utilities", () => {
    for (const c of ["ml-2", "pr-4", "left-0", "text-right", "border-l", "rounded-tr-lg", "-mr-1"])
      expect(PHYSICAL.test(c), c).toBe(true);
    for (const c of [
      "ms-2",
      "pe-4",
      "start-0",
      "text-start",
      "border-s",
      "rounded-se-lg",
      "inset-x-0",
      "translate-y-1/2",
    ]) {
      expect(PHYSICAL.test(c), c).toBe(false);
    }
  });
});
