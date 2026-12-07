// Cloud Storage rules: recordings are never reachable through the client SDK, for any role. Run with: pnpm test:rules.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, test } from "vitest";
import { assertFails, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { getBytes, ref, uploadString } from "firebase/storage";

const A = "bizA";
const PATH = `recordings/${A}/call1.wav`;
let env;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-rdvia",
    storage: { rules: readFileSync(new URL("../storage.rules", import.meta.url), "utf8") },
  });
  await env.withSecurityRulesDisabled(async (ctx) => {
    await uploadString(ref(ctx.storage(), PATH), "RIFF");
  });
});
afterAll(async () => {
  await env?.cleanup();
});

const owner = () => env.authenticatedContext("owner", { r: { [A]: "owner" } }).storage();
const staff = () => env.authenticatedContext("staff", { r: { [A]: "staff" } }).storage();
const anon = () => env.unauthenticatedContext().storage();

describe("call recordings", () => {
  for (const [who, storage] of [
    ["owner", owner],
    ["staff", staff],
    ["anonymous", anon],
  ]) {
    test(`${who} cannot read or write`, async () => {
      await assertFails(getBytes(ref(storage(), PATH)));
      await assertFails(uploadString(ref(storage(), `recordings/${A}/new.wav`), "RIFF"));
    });
  }
});
