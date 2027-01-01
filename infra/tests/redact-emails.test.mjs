import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { redactEmails } from "../scripts/redact-emails.mjs";

describe("redactEmails", () => {
  it.each([
    ["owner@example.test, uid abc123, granted 2026-12-17, ok", "ow***@***, uid abc123, granted 2026-12-17, ok"],
    ["from first.last+tag@mail.example.test to b@example.test.", "from fi***@*** to b***@***"],
    ['error: no user "jo@example.test" (<x_y@example.test>)', 'error: no user "jo***@***" (<x_***@***>)'],
    ["2 operators in rdvia-staging\n  (no email), uid abc", "2 operators in rdvia-staging\n  (no email), uid abc"],
  ])("%s", (text, expected) => {
    expect(redactEmails(text)).toBe(expected);
  });

  it("filters its standard input", () => {
    const script = fileURLToPath(new URL("../scripts/redact-emails.mjs", import.meta.url));
    const run = spawnSync(process.execPath, [script], { input: "a\nowner@example.test\n", encoding: "utf8" });
    expect(run).toMatchObject({ status: 0, stdout: "a\now***@***\n", stderr: "" });
  });

  it("is the only way platform-admin.yml prints the command's output", () => {
    const text = readFileSync(new URL("../../.github/workflows/platform-admin.yml", import.meta.url), "utf8");
    expect(text).toMatch(/platform-admin\.mjs "\$\{args\[@\]\}" > out\.txt 2>&1/);
    expect(text).toContain("node infra/scripts/redact-emails.mjs < out.txt > public.txt");
    expect(text.match(/out\.txt/g)).toHaveLength(2);
  });
});
