/** The dashboard answers before the emulators and functions are ready: wait for the `health` function too. */
const HEALTH_URL = process.env.E2E_HEALTH_URL ?? "http://127.0.0.1:5001/demo-rdvia/europe-west1/health";
const FIRESTORE_URL = "http://127.0.0.1:8080/";

async function ready(url: string): Promise<boolean> {
  try {
    const res = await fetch(url);
    return res.status < 500;
  } catch {
    return false;
  }
}

export default async function globalSetup(): Promise<void> {
  const deadline = Date.now() + 240_000;
  for (;;) {
    if ((await ready(HEALTH_URL)) && (await ready(FIRESTORE_URL))) return;
    if (Date.now() > deadline)
      throw new Error(`The emulators are not ready: ${HEALTH_URL} or ${FIRESTORE_URL} is down.`);
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
}
