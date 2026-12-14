import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";

/** Test-only password for accounts created on the local Auth emulator. Not a secret. */
export const PASSWORD = "E2e-Local-Test-9137!";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const FIRESTORE_REST = "http://127.0.0.1:8080/v1/projects/demo-rdvia/databases/(default)/documents";

/** Short unique id so reruns on the same emulator never collide (e-mails, business names, phone numbers). */
export const uniqueId = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export async function signUp(page: Page, email: string): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: "No account yet? Create one" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/onboarding/);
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

/** A day the default opening hours cover (Monday to Saturday), at least two days ahead, and how many weeks ahead of the current agenda week it falls. */
export function bookableDay(): { iso: string; weeksAhead: number } {
  const pad = (n: number) => String(n).padStart(2, "0");
  const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const today = dayStart(new Date());
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
  for (let offset = 2; offset < 9; offset++) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
    if (d.getDay() === 0) continue;
    return {
      iso: `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      // Whole days first (a daylight-saving change makes a day 23 or 25 hours), then whole weeks.
      weeksAhead: Math.floor(Math.round((dayStart(d).getTime() - monday.getTime()) / 86_400_000) / 7),
    };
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

/** Id of the business with this name, read from the Firestore emulator (its REST API accepts the owner token). */
export async function businessIdByName(name: string): Promise<string> {
  const res = await fetch(`${FIRESTORE_REST}/businesses?pageSize=300`, { headers: { Authorization: "Bearer owner" } });
  const body = (await res.json()) as { documents?: { name: string; fields?: { name?: { stringValue?: string } } }[] };
  const found = body.documents?.find((d) => d.fields?.name?.stringValue === name);
  if (!found) throw new Error(`business "${name}" not found in the Firestore emulator`);
  return found.name.split("/").pop() ?? "";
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
