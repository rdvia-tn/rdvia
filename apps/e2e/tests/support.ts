import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";

/** Test-only password for accounts created on the local Auth emulator. Not a secret. */
export const PASSWORD = "E2e-Local-Test-9137!";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const FIRESTORE_REST = "http://127.0.0.1:8080/v1/projects/demo-rdvia/databases/(default)/documents";
const AUTH_REST = "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/demo-rdvia";
const ADMIN = { Authorization: "Bearer owner" }; // the emulators accept it as an admin token

/** Short unique id so reruns on the same emulator never collide (e-mails, business names, phone numbers). */
export const uniqueId = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export async function signUp(page: Page, email: string): Promise<void> {
  await page.goto("./"); // relative: the dashboard lives under /app/
  await page.getByRole("button", { name: "No account yet? Create one" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/onboarding/);
}

/**
 * What a Rdvia operator does on the operator page (ADR-0019): a new account sets up a business only once approved.
 * Written straight into the Firestore emulator, like the functions' own tests do, so the suite needs no operator login.
 */
export async function approveAccount(email: string): Promise<void> {
  const list = await fetch(`${AUTH_REST}/accounts:batchGet?maxResults=1000`, { headers: ADMIN });
  if (!list.ok) throw new Error(`The Auth emulator answered ${String(list.status)} when listing the accounts.`);
  const { users } = (await list.json()) as { users?: { localId: string; email?: string }[] };
  const uid = users?.find((user) => user.email === email)?.localId;
  if (!uid) throw new Error(`account ${email} not found in the Auth emulator`);

  const now = new Date().toISOString();
  const res = await fetch(`${FIRESTORE_REST}/accountRequests/${uid}`, {
    method: "PATCH",
    headers: { ...ADMIN, "Content-Type": "application/json" },
    body: JSON.stringify({
      fields: {
        status: { stringValue: "approved" },
        requestedAt: { timestampValue: now },
        decidedAt: { timestampValue: now },
        decidedBy: { stringValue: "e2e-operator" },
      },
    }),
  });
  if (!res.ok) throw new Error(`The Firestore emulator answered ${String(res.status)} when approving ${email}.`);
}

/** The four onboarding steps with one service and one staff member, then lands on the agenda. */
export async function completeOnboarding(page: Page, businessName: string): Promise<void> {
  await page.getByLabel("Business name").fill(businessName);
  await page.getByRole("button", { name: "Next" }).click();

  await page.getByLabel("Name (English)").fill("Check-up");
  await page.getByLabel("Price (TND)").fill("40");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("30 min")).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();

  await page.getByLabel("Name", { exact: true }).fill("Dr Test");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Dr Test")).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();

  await page.getByRole("button", { name: "Finish setup" }).click();
  await expect(page).toHaveURL(/\/agenda/);
}

const TUNIS = "Africa/Tunis";
const DAY_MS = 86_400_000;

/**
 * A day the default opening hours cover (Monday to Saturday), at least two days ahead, and how many weeks ahead of the
 * agenda's current week it falls. Days are counted in Tunis time, the time zone of a new business: the machine running
 * the suite (a CI runner is on UTC) may be on another date around midnight.
 */
export function bookableDay(now: Date = new Date()): { iso: string; weeksAhead: number } {
  const todayInTunis = new Intl.DateTimeFormat("en-CA", { timeZone: TUNIS }).format(now); // YYYY-MM-DD
  const today = Date.parse(`${todayInTunis}T00:00:00Z`);
  // Whole days from here on, in UTC: no daylight-saving hour can shift them.
  const daysSinceMonday = (new Date(today).getUTCDay() + 6) % 7;
  for (let offset = 2; offset < 9; offset++) {
    const day = new Date(today + offset * DAY_MS);
    if (day.getUTCDay() === 0) continue; // Sunday: closed
    return { iso: day.toISOString().slice(0, 10), weeksAhead: Math.floor((daysSinceMonday + offset) / 7) };
  }
  throw new Error("unreachable: a week always has a bookable day");
}

/** Book the first free slot of the service from the agenda's "New appointment" dialog. */
export async function bookFirstSlot(page: Page, clientName: string, phone: string): Promise<number> {
  const { iso, weeksAhead } = bookableDay();
  await page.getByRole("button", { name: "New appointment" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Service").selectOption({ label: "Check-up" });
  await dialog.getByLabel("Date").fill(iso);
  await dialog
    .getByRole("button", { name: /^\d{2}:\d{2}/ })
    .first()
    .click();
  await dialog.getByLabel("Client name").fill(clientName);
  await dialog.getByLabel("Client phone (WhatsApp)").fill(phone);
  await dialog.getByLabel("Reason").selectOption("checkup");
  await dialog.getByRole("button", { name: "Book appointment" }).click();
  await expect(dialog).toBeHidden();
  return weeksAhead;
}

interface BusinessesPage {
  documents?: { name: string; fields?: { name?: { stringValue?: string } } }[];
  nextPageToken?: string;
}

/** Id of the business with this name, read from the Firestore emulator (its REST API accepts the owner token). */
export async function businessIdByName(name: string): Promise<string> {
  let pageToken = "";
  do {
    const url = `${FIRESTORE_REST}/businesses?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
    const res = await fetch(url, { headers: ADMIN });
    if (!res.ok) throw new Error(`The Firestore emulator answered ${String(res.status)} when listing the businesses.`);
    const page = (await res.json()) as BusinessesPage;
    const found = page.documents?.find((doc) => doc.fields?.name?.stringValue === name);
    if (found) return found.name.split("/").pop() ?? "";
    pageToken = page.nextPageToken ?? "";
  } while (pageToken);
  throw new Error(`business "${name}" not found in the Firestore emulator`);
}

/** Run one of the repo's own scripts against the emulators. */
function runScript(script: string, cwd: string, args: string[]): void {
  execFileSync(process.execPath, [join(ROOT, script), ...args], {
    cwd: join(ROOT, cwd),
    env: { ...process.env, FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080", FIREBASE_PROJECT_ID: "demo-rdvia" },
    stdio: "pipe",
  });
}

/** Connect a WhatsApp number to the business (what Rdvia does for a pilot), like `infra/scripts/link-whatsapp-number`. */
export function linkWhatsappNumber(businessId: string, phoneNumberId: string): void {
  runScript("infra/scripts/link-whatsapp-number.mjs", "infra", [businessId, phoneNumberId, "+21670000000"]);
}

/** Send a signed WhatsApp text to the emulated webhook, like Meta would (`services/functions/scripts/simulate-inbound`). */
export function simulateInboundMessage(phoneNumberId: string, from: string, text: string): void {
  runScript("services/functions/scripts/simulate-inbound.mjs", "services/functions", [
    "--number",
    phoneNumberId,
    "--from",
    from,
    "--name",
    "E2E",
    text,
  ]);
}
