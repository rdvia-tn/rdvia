import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

// The docs call the scripts through pnpm: `pnpm --filter @rdvia/infra smoke -- --project <id>`. pnpm 10 hands the
// "--" over as written. Each script must still read the flags that follow it.
const script = (path) => fileURLToPath(new URL(path, import.meta.url));

/** Run a script as pnpm does, with "--" before its arguments. Never rejects: the exit code is part of the answer. */
async function viaPnpm(path, args, env = {}) {
  try {
    const { stdout, stderr } = await promisify(execFile)(process.execPath, [script(path), "--", ...args], {
      env: { ...process.env, ...env },
      timeout: 20_000,
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    return { code: err.code, stdout: err.stdout ?? "", stderr: err.stderr ?? "" };
  }
}

describe('scripts called with the "--" that pnpm passes on', () => {
  it("smoke reads --base and runs its checks", async () => {
    // Nothing listens on port 9: every check fails, which shows that the checks ran against --base.
    const result = await viaPnpm("../scripts/smoke.mjs", ["--base", "http://127.0.0.1:9/none"]);
    expect(result.stderr).not.toContain("Unexpected argument");
    expect(result.stdout).toContain("FAIL health answers 200 with status ok");
    expect(result.stdout).toMatch(/\d+ of \d+ checks failed/);
    expect(result.code).toBe(1);
  });

  it("pilot-readiness reads --project and --business", async () => {
    const result = await viaPnpm("../scripts/pilot-readiness.mjs", ["--project", "demo-rdvia", "--business", "nobody"]);
    expect(result.stderr).not.toContain("Unexpected argument");
    expect(result.stdout).toContain("not ready"); // the business does not exist on the emulator
    expect(result.code).toBe(1);
  });

  it("whatsapp-templates reads --waba, and stops at the missing token", async () => {
    const result = await viaPnpm("../scripts/whatsapp-templates.mjs", ["--waba", "123456789"], {
      WHATSAPP_ACCESS_TOKEN: "",
    });
    expect(result.stderr).not.toContain("Unexpected argument");
    expect(result.stderr).not.toContain("usage:");
    expect(result.stderr).toContain("WHATSAPP_ACCESS_TOKEN is not set");
    expect(result.code).toBe(2);
  });

  it("simulate reads --number and the message, and signs what it sends", async () => {
    const received = [];
    const server = createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", () => {
        received.push({ raw, signature: req.headers["x-hub-signature-256"] });
        res.end("EVENT_RECEIVED");
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const result = await viaPnpm(
        "../../services/functions/scripts/simulate-inbound.mjs",
        ["--number", "1234567890", "Bonjour, un rdv lundi ?"],
        { WEBHOOK_URL: `http://127.0.0.1:${server.address().port}/whatsappWebhook`, WHATSAPP_APP_SECRET: "test-secret" },
      );
      expect(result.stderr).not.toContain("usage:");
      expect(result.stdout).toContain("200 EVENT_RECEIVED");
      expect(result.code).toBe(0);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
    expect(received).toHaveLength(1);
    const value = JSON.parse(received[0].raw).entry[0].changes[0].value;
    expect(value.metadata.phone_number_id).toBe("1234567890");
    expect(value.messages[0].text.body).toBe("Bonjour, un rdv lundi ?");
    expect(received[0].signature).toBe(
      `sha256=${createHmac("sha256", "test-secret").update(received[0].raw).digest("hex")}`,
    );
  });
});
