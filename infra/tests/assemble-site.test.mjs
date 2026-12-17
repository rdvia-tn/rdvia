import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assembleSite } from "../scripts/assemble-site.mjs";

let dir;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function build(indexHtml) {
  dir = mkdtempSync(join(tmpdir(), "assemble-"));
  const dist = join(dir, "dist");
  mkdirSync(join(dist, "assets"), { recursive: true });
  writeFileSync(join(dist, "index.html"), indexHtml);
  writeFileSync(join(dist, "assets", "index-abc.js"), "console.log(1)");
  return { dist, target: join(dir, "landing", "app") };
}

describe("assembleSite", () => {
  it("copies the app build under the landing page and replaces the previous copy", () => {
    const { dist, target } = build('<script type="module" src="/app/assets/index-abc.js"></script>');
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "stale.js"), "old");
    assembleSite({ dist, target });
    expect(readFileSync(join(target, "assets", "index-abc.js"), "utf8")).toBe("console.log(1)");
    expect(existsSync(join(target, "stale.js"))).toBe(false);
  });

  it("refuses a build made for another path", () => {
    const { dist, target } = build('<script type="module" src="/assets/index-abc.js"></script>');
    expect(() => assembleSite({ dist, target })).toThrow(/not built for \/app\//);
    expect(existsSync(target)).toBe(false);
  });

  it("refuses a missing build", () => {
    dir = mkdtempSync(join(tmpdir(), "assemble-"));
    expect(() => assembleSite({ dist: join(dir, "dist"), target: join(dir, "app") })).toThrow(/build the dashboard/);
  });
});
