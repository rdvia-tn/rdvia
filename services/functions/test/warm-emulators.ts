// Vitest globalSetup for the integration project: wakes the Firestore and Auth emulators before any test
// starts its 20 s clock. The first request to a cold emulator costs several seconds (about 8 s on GitHub
// runners, more while other packages' tests share the CPU), so whichever test ran first could time out.
import { deleteApp, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

export default async function warmEmulators(): Promise<void> {
  if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    throw new Error("Run inside `firebase emulators:exec --only firestore,auth` (see package.json test script)");
  }
  // `test.env` only reaches the test workers; this runs in the main process.
  process.env.METADATA_SERVER_DETECTION ??= "none";
  const app = initializeApp({ projectId: "demo-rdvia" }, "warm-emulators");
  try {
    const ref = getFirestore(app).doc("warmup/emulators");
    await ref.set({ at: Date.now() });
    await ref.delete();
    const user = await getAuth(app).createUser({});
    await getAuth(app).deleteUser(user.uid);
  } finally {
    await deleteApp(app);
  }
}
