// Rdvia operator role (ADR-0015): what platform-admin.mjs does, apart from the command line, so that it is tested
// on the emulators (tests/platform-admin.test.mjs).
//
// An operator is a `platformAdmins/{uid}` document (what the `api` function checks) plus the `pa` custom claim
// (what the dashboard uses to show the /operator page).
import { parseArgs } from "node:util";
import { FieldValue } from "firebase-admin/firestore";

export const USAGE = [
  "usage: platform-admin.mjs grant|revoke <email> [--project <projectId>] [--yes]",
  "       platform-admin.mjs list [--project <projectId>]",
].join("\n");

const EMAIL = /^[^\s@]+@[^\s@]+[.][^\s@]{2,}$/;
const PROJECT = /^[a-z][a-z0-9-]{4,29}$/;
const COLLECTION = "platformAdmins";
const NO_ACCOUNT = "No account with this email. The operator signs up in the dashboard first.";
/** `auth.getUsers` takes at most 100 identifiers a call. */
const LOOKUP_BATCH = 100;

/** A failure to explain to the person at the terminal, without a stack trace. */
export class OperatorError extends Error {}

/**
 * Read the command line and the environment. Returns `{ error }` when the call cannot run as written.
 *
 * The project comes from `--project`, else FIREBASE_PROJECT_ID, GOOGLE_CLOUD_PROJECT or GCLOUD_PROJECT. It is never
 * guessed from the credentials: a command that writes says where.
 * `emulator` needs both emulator hosts. With only one, half of a grant would reach the real project.
 *
 * @param {string[]} argv arguments after the script name
 * @param {Record<string, string | undefined>} env
 * @returns {{ error: string } | { action: "grant" | "revoke" | "list", email: string | null, projectId: string, emulator: boolean, confirmed: boolean }}
 */
export function parseCommand(argv, env) {
  let parsed;
  try {
    parsed = parseArgs({
      // `pnpm --filter @rdvia/infra platform-admin -- grant …` hands the "--" over as written, and parseArgs would
      // then read every flag after it as a positional.
      args: argv.filter((arg) => arg !== "--"),
      allowPositionals: true,
      options: { project: { type: "string" }, yes: { type: "boolean", default: false } },
    });
  } catch {
    return { error: USAGE };
  }
  const [action, email, ...rest] = parsed.positionals;
  const wantsEmail = action === "grant" || action === "revoke";
  if ((!wantsEmail && action !== "list") || rest.length > 0) return { error: USAGE };
  if (wantsEmail ? !EMAIL.test(email ?? "") : email !== undefined) return { error: USAGE };

  const firestoreEmulator = Boolean(env.FIRESTORE_EMULATOR_HOST);
  if (firestoreEmulator !== Boolean(env.FIREBASE_AUTH_EMULATOR_HOST)) {
    return {
      error:
        "Set both FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST, or neither: with only one, half of the change would go to the real project.",
    };
  }
  const projectId =
    parsed.values.project ?? (env.FIREBASE_PROJECT_ID || env.GOOGLE_CLOUD_PROJECT || env.GCLOUD_PROJECT);
  if (!PROJECT.test(projectId ?? "")) {
    return { error: `Say which project: --project <projectId> (for the emulators: --project demo-rdvia).\n${USAGE}` };
  }
  return {
    action,
    email: wantsEmail ? email : null,
    projectId,
    emulator: firestoreEmulator,
    confirmed: parsed.values.yes,
  };
}

/** The claims to keep (`r`: business roles, set by the functions), without `pa`. */
function otherClaims(user) {
  const claims = { ...user.customClaims };
  delete claims.pa;
  return claims;
}

async function findUser(auth, email) {
  try {
    return await auth.getUserByEmail(email);
  } catch (err) {
    // Only "not found" means not found: wrong credentials or a network failure must not read as a missing account.
    if (err?.code === "auth/user-not-found") return null;
    throw err;
  }
}

const PROVIDERS = { password: "email and password", "google.com": "Google" };

/**
 * What the person granting the role should check first: is this account really the operator's?
 * The dashboard does not verify email addresses, so anyone can create a password account with any address.
 *
 * @returns {{ lines: string[], warning: string | null }}
 */
export function describeAccount(user) {
  const providers = user.providerData.map((p) => PROVIDERS[p.providerId] ?? p.providerId);
  const created = new Date(user.metadata.creationTime);
  return {
    lines: [
      `uid ${user.uid}`,
      `created ${Number.isNaN(created.getTime()) ? "unknown" : created.toISOString().slice(0, 10)}`,
      `signs in with ${providers.length > 0 ? providers.join(", ") : "nothing yet"}`,
      `email verified: ${user.emailVerified ? "yes" : "no"}`,
    ],
    warning: user.emailVerified
      ? null
      : "Warning: this email address is not verified, and anyone can create an account with any address. Check the uid and the creation date in the Firebase console (Authentication > Users) before you trust this account.",
  };
}

/** `platformAdmins` documents of an account that was deleted since: account deletion does not remove them. */
async function leftOf(db, email) {
  return (await db.collection(COLLECTION).where("email", "==", email).get()).docs;
}

/** Make the account an operator. Returns the user, or throws OperatorError when there is no such account. */
export async function grantOperator({ auth, db }, email) {
  const user = await findUser(auth, email);
  if (!user) throw new OperatorError(NO_ACCOUNT);
  await db.doc(`${COLLECTION}/${user.uid}`).set({ email: user.email ?? null, createdAt: FieldValue.serverTimestamp() });
  await auth.setCustomUserClaims(user.uid, { ...otherClaims(user), pa: true });
  return user;
}

/**
 * Take the role away: the document, the claim, and the sessions (so the dashboard drops the page at once).
 * When the account was deleted since, removes what is left of it in `platformAdmins`.
 *
 * @returns {Promise<{ uid: string, accountDeleted: boolean }[]>} what was revoked
 */
export async function revokeOperator({ auth, db }, email) {
  const user = await findUser(auth, email);
  if (!user) {
    const left = await leftOf(db, email);
    if (left.length === 0) throw new OperatorError(NO_ACCOUNT);
    await Promise.all(left.map((d) => d.ref.delete()));
    return left.map((d) => ({ uid: d.id, accountDeleted: true }));
  }
  await db.doc(`${COLLECTION}/${user.uid}`).delete();
  await auth.setCustomUserClaims(user.uid, otherClaims(user));
  await auth.revokeRefreshTokens(user.uid);
  return [{ uid: user.uid, accountDeleted: false }];
}

/**
 * Every operator, with what is out of step: no account any more, or no `pa` claim (the page would not show).
 *
 * @returns {Promise<{ uid: string, email: string | null, grantedAt: Date | null, account: boolean, claim: boolean }[]>}
 */
export async function listOperators({ auth, db }) {
  const snap = await db.collection(COLLECTION).get();
  const users = new Map();
  for (let i = 0; i < snap.docs.length; i += LOOKUP_BATCH) {
    const ids = snap.docs.slice(i, i + LOOKUP_BATCH).map((d) => ({ uid: d.id }));
    for (const user of (await auth.getUsers(ids)).users) users.set(user.uid, user);
  }
  return snap.docs
    .map((d) => {
      const user = users.get(d.id);
      const data = d.data();
      return {
        uid: d.id,
        email: user?.email ?? data.email ?? null,
        grantedAt: data.createdAt?.toDate?.() ?? null,
        account: Boolean(user),
        claim: user?.customClaims?.pa === true,
      };
    })
    .sort((a, b) => (a.email ?? "").localeCompare(b.email ?? "") || a.uid.localeCompare(b.uid));
}

/**
 * Run a parsed command. Returns what to print and the exit code: 0 done, 1 failed, 2 nothing changed because the
 * command needs `--yes`.
 *
 * On a real project, `grant` and `revoke` without `--yes` only show the account they would change.
 *
 * @param {Exclude<ReturnType<typeof parseCommand>, { error: string }>} command
 * @param {{ auth: import("firebase-admin/auth").Auth, db: import("firebase-admin/firestore").Firestore }} clients
 * @returns {Promise<{ exitCode: 0 | 1 | 2, lines: string[] }>}
 */
export async function runCommand(command, clients) {
  const where = `${command.projectId}${command.emulator ? " (emulator)" : ""}`;
  try {
    if (command.action === "list") {
      const operators = await listOperators(clients);
      return {
        exitCode: 0,
        lines: [
          `${operators.length} ${operators.length === 1 ? "operator" : "operators"} in ${where}`,
          ...operators.map((o) => `  ${operatorLine(o)}`),
        ],
      };
    }
    if (!command.emulator && !command.confirmed) {
      const user = await findUser(clients.auth, command.email);
      if (!user && (command.action === "grant" || (await leftOf(clients.db, command.email)).length === 0)) {
        throw new OperatorError(NO_ACCOUNT);
      }
      const account = user ? describeAccount(user) : null;
      return {
        exitCode: 2,
        lines: [
          `This would ${command.action} the operator role on ${where}:`,
          ...(account ? [`  ${account.lines.join(", ")}`] : ["  an account that was deleted since (its entry is removed)"]),
          ...(account?.warning && command.action === "grant" ? [account.warning] : []),
          "Nothing was changed. Run the same command with --yes to do it.",
        ],
      };
    }
    if (command.action === "grant") {
      const user = await grantOperator(clients, command.email);
      const account = describeAccount(user);
      return {
        exitCode: 0,
        lines: [
          `granted operator role on ${where}: ${account.lines.join(", ")}`,
          ...(account.warning ? [account.warning] : []),
          "They sign out and in again (or wait up to an hour) to see the Operator page.",
        ],
      };
    }
    const revoked = await revokeOperator(clients, command.email);
    return {
      exitCode: 0,
      lines: revoked.map(
        (r) => `revoked operator role on ${where}: uid ${r.uid}${r.accountDeleted ? " (account already deleted)" : ""}`,
      ),
    };
  } catch (err) {
    if (err instanceof OperatorError) return { exitCode: 1, lines: [err.message] };
    throw err;
  }
}

function operatorLine(o) {
  const granted = o.grantedAt ? `granted ${o.grantedAt.toISOString().slice(0, 10)}` : "granted at an unknown date";
  const state = !o.account
    ? "ACCOUNT DELETED: run revoke with this email"
    : !o.claim
      ? "NO `pa` CLAIM (the Operator page does not show): run grant again"
      : "ok";
  return `${o.email ?? "(no email)"}, uid ${o.uid}, ${granted}, ${state}`;
}
