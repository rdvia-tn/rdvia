import { readEnv } from "./config";

const full = {
  EXPO_PUBLIC_FIREBASE_API_KEY: "key",
  EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN: "demo.firebaseapp.com",
  EXPO_PUBLIC_FIREBASE_PROJECT_ID: "demo",
  EXPO_PUBLIC_FIREBASE_APP_ID: "1:2:web:3",
};

describe("readEnv", () => {
  it("needs every Firebase value", () => {
    expect(readEnv(full).firebase).toEqual({
      apiKey: "key",
      authDomain: "demo.firebaseapp.com",
      projectId: "demo",
      appId: "1:2:web:3",
    });
    expect(readEnv({ ...full, EXPO_PUBLIC_FIREBASE_APP_ID: "" }).firebase).toBeNull();
  });
  it("uses the emulators only when asked, on the given host", () => {
    expect(readEnv(full).emulatorHost).toBeNull();
    expect(readEnv({ ...full, EXPO_PUBLIC_USE_EMULATORS: "true" }).emulatorHost).toBe("127.0.0.1");
    expect(
      readEnv({ ...full, EXPO_PUBLIC_USE_EMULATORS: "true", EXPO_PUBLIC_EMULATOR_HOST: " 10.0.2.2 " }).emulatorHost,
    ).toBe("10.0.2.2");
  });
});
