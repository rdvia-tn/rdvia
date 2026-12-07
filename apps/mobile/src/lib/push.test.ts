import { registerPush, type PushEnv } from "./push";

jest.mock("./api", () => ({ run: jest.fn() }));

function fakeEnv(overrides: Partial<PushEnv> = {}) {
  const calls: string[] = [];
  const env: PushEnv = {
    isDevice: true,
    platform: "android",
    projectId: "project-1",
    ensureChannel: () => {
      calls.push("channel");
      return Promise.resolve();
    },
    permission: () => {
      calls.push("permission");
      return Promise.resolve({ granted: false, canAskAgain: true });
    },
    requestPermission: () => {
      calls.push("request");
      return Promise.resolve(true);
    },
    expoToken: (projectId) => {
      calls.push(`token:${projectId}`);
      return Promise.resolve("ExponentPushToken[abc]");
    },
    register: (device) => {
      calls.push(`register:${device.platform}:${device.language}:${device.token}`);
      return Promise.resolve();
    },
    saveToken: (token) => {
      calls.push(`save:${token}`);
      return Promise.resolve();
    },
    ...overrides,
  };
  return { env, calls };
}

describe("registerPush", () => {
  it("creates the channel before asking, then registers the token in the app language", async () => {
    const { env, calls } = fakeEnv();
    await expect(registerPush(env, "ar")).resolves.toBe("registered");
    expect(calls).toEqual([
      "channel",
      "permission",
      "request",
      "token:project-1",
      "register:android:ar:ExponentPushToken[abc]",
      "save:ExponentPushToken[abc]",
    ]);
  });

  it("does not ask again once granted", async () => {
    const { env, calls } = fakeEnv({ permission: () => Promise.resolve({ granted: true, canAskAgain: true }) });
    await registerPush(env, "fr");
    expect(calls).not.toContain("request");
  });

  it("stops when the member refuses or cannot be asked", async () => {
    const refused = fakeEnv({ requestPermission: () => Promise.resolve(false) });
    await expect(registerPush(refused.env, "fr")).resolves.toBe("denied");
    const blocked = fakeEnv({ permission: () => Promise.resolve({ granted: false, canAskAgain: false }) });
    await expect(registerPush(blocked.env, "fr")).resolves.toBe("denied");
    expect(blocked.calls).not.toContain("request");
    expect(refused.calls.some((c) => c.startsWith("register"))).toBe(false);
  });

  it("is unavailable on simulators, on the web and without an Expo project id", async () => {
    for (const overrides of [{ isDevice: false }, { platform: "web" }, { projectId: null }]) {
      const { env, calls } = fakeEnv(overrides);
      await expect(registerPush(env, "en")).resolves.toBe("unavailable");
      expect(calls).toEqual([]);
    }
  });

  it("lets a server error through, without saving the token", async () => {
    const { env, calls } = fakeEnv({ register: () => Promise.reject(new Error("unavailable")) });
    await expect(registerPush(env, "fr")).rejects.toThrow("unavailable");
    expect(calls.some((c) => c.startsWith("save"))).toBe(false);
  });
});
