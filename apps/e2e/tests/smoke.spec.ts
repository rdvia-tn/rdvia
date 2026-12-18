import { expect, test, type Page } from "@playwright/test";
import {
  bookFirstSlot,
  approveAccount,
  businessIdByName,
  completeOnboarding,
  linkWhatsappNumber,
  signUp,
  simulateInboundMessage,
  uniqueId,
} from "./support";

/**
 * Smoke flows for the owner dashboard, in order: each step builds on the business created by the first one.
 * Everything runs on the local emulators with throw-away data (no real client, number or payment).
 */
test.describe.configure({ mode: "serial" });

const id = uniqueId();
const email = `e2e-${id}@rdvia.test`;
const businessName = `E2E Clinic ${id}`;
const clientName = `E2E Client ${id}`;
// Digits only: used as the fake WhatsApp phone number id and, with a prefix, as the fake client number.
const phoneNumberId = String(Date.now());

let page: Page;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
});

test.afterAll(async () => {
  await page.close();
});

test("sign up and onboarding lead to the agenda", async () => {
  await signUp(page, email);
  // A new account waits for a Rdvia operator: approve it, and the set-up opens by itself.
  await approveAccount(email);
  await completeOnboarding(page, businessName);
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible();
  await expect(page.getByText(businessName)).toBeVisible();
});

test("an owner can create a booking", async () => {
  const weeksAhead = await bookFirstSlot(page, clientName, "20000001");
  // The booking is a few days ahead: open the week view and move to its week.
  await page.getByRole("button", { name: "Week" }).click();
  for (let week = 0; week < weeksAhead; week++) await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText(clientName).first()).toBeVisible();
});

test("a client asking for a person is flagged in the inbox and the team replies", async () => {
  linkWhatsappNumber(await businessIdByName(businessName), phoneNumberId);
  simulateInboundMessage(phoneNumberId, "+21699000001", "Je veux parler à quelqu'un");

  await page.getByRole("link", { name: "Inbox" }).click();
  await page.getByRole("button", { name: "Needs attention" }).click();
  const conversation = page.getByRole("link", { name: /Needs attention/ }).first();
  await expect(conversation).toBeVisible({ timeout: 60_000 });
  await conversation.click();

  // The assistant hands a request for a person to the team: the thread is flagged and the team is answering.
  await expect(page.getByText("The team is answering")).toBeVisible();
  await expect(page.getByText(/^Needs attention · /)).toBeVisible();
  await expect(page.getByText("Je veux parler à quelqu'un")).toBeVisible();

  // The team replies (sent through the mock WhatsApp Graph API).
  await page.getByPlaceholder("Write a reply…").fill("Bonjour, je vous rappelle tout de suite.");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Bonjour, je vous rappelle tout de suite.")).toBeVisible();

  // Handing back and taking over again switches who answers.
  await page.getByRole("button", { name: "Hand back to the assistant" }).click();
  await expect(page.getByText("The assistant is answering")).toBeVisible();
  await page.getByRole("button", { name: "Take over" }).click();
  await expect(page.getByText("The team is answering")).toBeVisible();
});

test("an owner exports a client's data and deletes the client", async () => {
  await page.getByRole("link", { name: "Clients" }).click();
  await expect(page.getByRole("heading", { name: "Clients" })).toBeVisible();
  await page.getByLabel("Search by name or phone").fill(clientName);
  await expect(page.getByText(clientName)).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: `Export data: ${clientName}` }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^rdvia-client-[A-Za-z0-9]+-\d{4}-\d{2}-\d{2}\.json$/);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array));
  const exported = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
  expect(Object.keys(exported).sort()).toEqual(["appointments", "calls", "client", "conversations", "payments"]);
  expect(exported.appointments).toHaveLength(1);
  await expect(page.getByText(/saved to your downloads/)).toBeVisible();

  await page.getByRole("button", { name: `Delete: ${clientName}` }).click();
  const dialog = page.getByRole("dialog", { name: "Delete this client?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Delete the client" }).click();
  await expect(page.getByText(/Client deleted\. Appointments made anonymous: 1\./)).toBeVisible();
  await expect(page.getByText(clientName)).toBeHidden();
});

/** Whether the side menu sits in the right half of the window (the menu is a vertical list, so compare its position). */
async function menuIsOnTheRight(page: Page): Promise<boolean> {
  const menu = await page.getByRole("navigation").first().boundingBox();
  const window = page.viewportSize();
  if (!menu || !window) throw new Error("the menu or the window has no size");
  return menu.x + menu.width / 2 > window.width / 2;
}

test("Arabic switches the dashboard to right-to-left", async () => {
  await page.getByRole("link", { name: "Agenda" }).click();
  await page.locator("header select").selectOption("ar");

  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  await expect(page.getByRole("heading", { name: "المواعيد" })).toBeVisible();

  // The side menu is mirrored: on the right in RTL.
  await expect(async () => {
    expect(await menuIsOnTheRight(page)).toBe(true);
  }).toPass();

  await page.locator("header select").selectOption("en");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(async () => {
    expect(await menuIsOnTheRight(page)).toBe(false);
  }).toPass();
});
