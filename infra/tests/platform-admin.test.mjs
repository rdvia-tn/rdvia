import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { deleteApp, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import {
  describeAccount,
  grantOperator,
  listOperators,
  OperatorError,
  parseCommand,
  revokeOperator,
  runCommand,
  USAGE,
} from "../scripts/platform-admin-lib.mjs";

const EMULATORS = { FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080", FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099" };

describe("parseCommand", () => {
  it("reads grant, revoke and list", () => {
    expect(parseCommand(["grant", "ops@example.test", "--project", "demo-rdvia"], EMULATORS)).toEqual({
      action: "grant",
      email: "ops@example.test",
      projectId: "demo-rdvia",
      emulator: true,
      confirmed: false,
    });
    expect(parseCommand(["revoke", "ops@example.test", "--yes", "--project", "rdvia-b824f"], {})).toEqual({
      action: "revoke",
      email: "ops@example.test",
      projectId: "rdvia-b824f",
      emulator: false,
      confirmed: true,
    });
    expect(parseCommand(["list", "--project", "rdvia-b824f"], {})).toMatchObject({ action: "list", email: null });
  });

  it("reads the flags after the \"--\" that pnpm passes on", () => {
    // pnpm --filter @rdvia/infra platform-admin -- grant ops@example.test --project rdvia-b824f --yes
    expect(parseCommand(["--", "grant", "ops@example.test", "--project", "rdvia-b824f", "--yes"], {})).toEqual({
      action: "grant",
      email: "ops@example.test",
      projectId: "rdvia-b824f",
      emulator: false,
      confirmed: true,
    });
  });

  it("takes the project from --project, then from the environment", () => {
    const env = { FIREBASE_PROJECT_ID: "rdvia-staging" };
    expect(parseCommand(["list"], env)).toMatchObject({ projectId: "rdvia-staging" });
    expect(parseCommand(["list", "--project", "rdvia-b824f"], env)).toMatchObject({ projectId: "rdvia-b824f" });
    expect(parseCommand(["list"], { GCLOUD_PROJECT: "demo-rdvia" })).toMatchObject({ projectId: "demo-rdvia" });
  });

  it("never guesses the project", () => {
    expect(parseCommand(["grant", "ops@example.test", "--yes"], {}).error).toContain("Say which project");
    expect(parseCommand(["list", "--project", "Not A Project"], {}).error).toContain("Say which project");
  });

  it.each([
    [[]],
    [["promote", "ops@example.test"]],
    [["grant"]],
    [["grant", "not-an-email"]],
    [["grant", "ops@example.test", "other@example.test"]],
    [["list", "ops@example.test"]],
    [["grant", "ops@example.test", "--force"]],
  ])("answers %j with the usage", (argv) => {
    expect(parseCommand([...argv, "--project", "demo-rdvia"], EMULATORS)).toEqual({ error: USAGE });
  });

  it("refuses half an emulator setup, which would write the other half to the real project", () => {
    for (const name of Object.keys(EMULATORS)) {
      const command = parseCommand(["grant", "ops@example.test", "--project", "rdvia-b824f", "--yes"], {
        [name]: EMULATORS[name],
      });
      expect(command.error).toContain("or neither");
    }
  });
});

describe("operators on the emulators", () => {
  const app = initializeApp({ projectId: "demo-rdvia" }, "platform-admin-test");
  const clients = { auth: getAuth(app), db: getFirestore(app) };
  const created = [];

  async function account(email, extra = {}) {
    const user = await clients.auth.createUser({ email, password: "secret123", ...extra });
    created.push(user.uid);
    return user;
  }
  const doc = (uid) => clients.db.doc(`platformAdmins/${uid}`).get();
  const claims = async (uid) => (await clients.auth.getUser(uid)).customClaims ?? {};
  const emulator = (action, email = null) => ({
    action,
    email,
    projectId: "demo-rdvia",
    emulator: true,
    confirmed: false,
  });
  const real = (action, email, confirmed) => ({ action, email, projectId: "rdvia-b824f", emulator: false, confirmed });

  afterEach(async () => {
    await clients.auth.deleteUsers(created.splice(0));
    const left = await clients.db.collection("platformAdmins").get();
    await Promise.all(left.docs.map((d) => d.ref.delete()));
  });
  afterAll(() => deleteApp(app));

  it("grant writes the document and the claim, and keeps the business roles", async () => {
    const user = await account("ops@example.test");
    await clients.auth.setCustomUserClaims(user.uid, { r: { b1: "owner" } });

    const granted = await grantOperator(clients, "ops@example.test");

    expect(granted.uid).toBe(user.uid);
    const snap = await doc(user.uid);
    expect(snap.data()).toEqual({ email: "ops@example.test", createdAt: expect.any(Timestamp) });
    expect(await claims(user.uid)).toEqual({ r: { b1: "owner" }, pa: true });
  });

  it("revoke removes the document and the claim, and ends the sessions", async () => {
    const user = await account("ops@example.test");
    await clients.auth.setCustomUserClaims(user.uid, { r: { b1: "staff" } });
    await grantOperator(clients, "ops@example.test");

    expect(await revokeOperator(clients, "ops@example.test")).toEqual([{ uid: user.uid, accountDeleted: false }]);

    expect((await doc(user.uid)).exists).toBe(false);
    expect(await claims(user.uid)).toEqual({ r: { b1: "staff" } });
    expect((await clients.auth.getUser(user.uid)).tokensValidAfterTime).toBeTruthy();
  });

  it("an email with no account changes nothing", async () => {
    await expect(grantOperator(clients, "nobody@example.test")).rejects.toThrow(OperatorError);
    await expect(revokeOperator(clients, "nobody@example.test")).rejects.toThrow(/signs up in the dashboard first/);
    expect((await clients.db.collection("platformAdmins").get()).empty).toBe(true);

    const result = await runCommand(emulator("grant", "nobody@example.test"), clients);
    expect(result).toEqual({ exitCode: 1, lines: [expect.stringContaining("No account with this email")] });
  });

  it("does not take a failing lookup for a missing account", async () => {
    const broken = { ...clients, auth: { getUserByEmail: () => Promise.reject(new Error("permission denied")) } };
    await expect(runCommand(emulator("grant", "ops@example.test"), broken)).rejects.toThrow("permission denied");
  });

  it("on a real project, grant without --yes shows the account and changes nothing", async () => {
    const user = await account("ops@example.test");

    const result = await runCommand(real("grant", "ops@example.test", false), clients);

    expect(result.exitCode).toBe(2);
    expect(result.lines.join("\n")).toContain(`uid ${user.uid}`);
    expect(result.lines.join("\n")).toContain("email verified: no");
    expect(result.lines.at(-1)).toBe("Nothing was changed. Run the same command with --yes to do it.");
    expect((await doc(user.uid)).exists).toBe(false);
    expect(await claims(user.uid)).toEqual({});
  });

  it("on a real project, revoke without --yes changes nothing either", async () => {
    const user = await account("ops@example.test");
    await grantOperator(clients, "ops@example.test");

    expect((await runCommand(real("revoke", "ops@example.test", false), clients)).exitCode).toBe(2);
    expect((await doc(user.uid)).exists).toBe(true);
    expect(await claims(user.uid)).toEqual({ pa: true });

    expect((await runCommand(real("revoke", "ops@example.test", true), clients)).exitCode).toBe(0);
    expect((await doc(user.uid)).exists).toBe(false);
  });

  it("warns when the email is not verified, and not when it is", async () => {
    await account("typed@example.test");
    await account("google@example.test", { emailVerified: true });

    const typed = await runCommand(real("grant", "typed@example.test", true), clients);
    expect(typed.exitCode).toBe(0);
    expect(typed.lines.join("\n")).toContain("Warning: this email address is not verified");

    const google = await runCommand(real("grant", "google@example.test", true), clients);
    expect(google.lines.join("\n")).not.toContain("Warning");
  });

  it("describes how the account signs in", async () => {
    const user = await account("ops@example.test");
    const { lines, warning } = describeAccount(user);
    expect(lines).toEqual([
      `uid ${user.uid}`,
      `created ${new Date().toISOString().slice(0, 10)}`,
      "signs in with email and password",
      "email verified: no",
    ]);
    expect(warning).toContain("not verified");
  });

  it("list shows every operator and what is out of step", async () => {
    const ok = await account("a-ok@example.test");
    const noClaim = await account("b-no-claim@example.test");
    const gone = await account("c-gone@example.test");
    for (const email of ["a-ok@example.test", "b-no-claim@example.test", "c-gone@example.test"]) {
      await grantOperator(clients, email);
    }
    await clients.auth.setCustomUserClaims(noClaim.uid, {});
    await clients.auth.deleteUser(gone.uid);

    expect(await listOperators(clients)).toEqual([
      { uid: ok.uid, email: "a-ok@example.test", grantedAt: expect.any(Date), account: true, claim: true },
      { uid: noClaim.uid, email: "b-no-claim@example.test", grantedAt: expect.any(Date), account: true, claim: false },
      { uid: gone.uid, email: "c-gone@example.test", grantedAt: expect.any(Date), account: false, claim: false },
    ]);

    const { exitCode, lines } = await runCommand(emulator("list"), clients);
    expect(exitCode).toBe(0);
    expect(lines[0]).toBe("3 operators in demo-rdvia (emulator)");
    expect(lines[1]).toMatch(/a-ok@example\.test, uid .+, granted \d{4}-\d{2}-\d{2}, ok$/);
    expect(lines[2]).toContain("NO `pa` CLAIM");
    expect(lines[3]).toContain("ACCOUNT DELETED");
  });

  it("revoke removes what a deleted account left behind", async () => {
    const user = await account("gone@example.test");
    await grantOperator(clients, "gone@example.test");
    await clients.auth.deleteUser(user.uid);

    const result = await runCommand(emulator("revoke", "gone@example.test"), clients);

    expect(result).toEqual({
      exitCode: 0,
      lines: [`revoked operator role on demo-rdvia (emulator): uid ${user.uid} (account already deleted)`],
    });
    expect((await doc(user.uid)).exists).toBe(false);
  });

  describe("from the command line", () => {
    const script = fileURLToPath(new URL("../scripts/platform-admin.mjs", import.meta.url));
    const run = (args, env = {}) =>
      spawnSync(process.execPath, [script, ...args], {
        encoding: "utf8",
        timeout: 20_000,
        env: { ...process.env, ...env },
      });

    it("grants, lists and revokes", async () => {
      const user = await account("cli@example.test");

      const granted = run(["grant", "cli@example.test", "--project", "demo-rdvia"]);
      expect(granted.status).toBe(0);
      expect(granted.stdout).toContain(`granted operator role on demo-rdvia (emulator): uid ${user.uid}`);
      expect(await claims(user.uid)).toEqual({ pa: true });

      const listed = run(["--", "list", "--project", "demo-rdvia"]); // as pnpm calls it
      expect(listed.status).toBe(0);
      expect(listed.stdout).toContain("1 operator in demo-rdvia (emulator)");
      expect(listed.stdout).toContain("cli@example.test");

      const revoked = run(["revoke", "cli@example.test", "--project", "demo-rdvia"]);
      expect(revoked.status).toBe(0);
      expect(await claims(user.uid)).toEqual({});
    });

    it("exits 1 for an email with no account", () => {
      const result = run(["grant", "nobody@example.test", "--project", "demo-rdvia"]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("No account with this email");
    });

    it("exits 2 before reaching any project when the call is wrong", () => {
      const usage = run(["grant", "--project", "demo-rdvia"]);
      expect(usage.status).toBe(2);
      expect(usage.stderr).toContain("usage: platform-admin.mjs");

      const half = run(["grant", "cli@example.test", "--project", "rdvia-b824f", "--yes"], {
        FIREBASE_AUTH_EMULATOR_HOST: "",
      });
      expect(half.status).toBe(2);
      expect(half.stderr).toContain("or neither");
    });
  });
});
