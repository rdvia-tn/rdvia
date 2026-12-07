import AsyncStorage from "@react-native-async-storage/async-storage";
import { PUSH_CHANNEL_ID, type Language, type PushPlatform } from "@rdvia/shared";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { run } from "./api";

/**
 * Push registration (ADR-0012), following https://docs.expo.dev/push-notifications/push-notifications-setup/:
 * Android channel first, then permission, then the Expo push token for this project, sent to the `api` callable.
 */

export type PushStatus = "registered" | "denied" | "unavailable";

const TOKEN_KEY = "rdvia.pushToken";

/** What registration needs from the phone and the server; injected so the flow is tested without native modules. */
export interface PushEnv {
  isDevice: boolean;
  platform: string;
  projectId: string | null;
  ensureChannel: () => Promise<void>;
  permission: () => Promise<{ granted: boolean; canAskAgain: boolean }>;
  requestPermission: () => Promise<boolean>;
  expoToken: (projectId: string) => Promise<string>;
  register: (device: { token: string; platform: PushPlatform; language: Language }) => Promise<void>;
  saveToken: (token: string) => Promise<void>;
}

function isPushPlatform(platform: string): platform is PushPlatform {
  return platform === "ios" || platform === "android";
}

export async function registerPush(env: PushEnv, language: Language): Promise<PushStatus> {
  if (!env.isDevice || !isPushPlatform(env.platform) || !env.projectId) return "unavailable";
  // Android 13+: the permission prompt only appears once a channel exists.
  await env.ensureChannel();
  const current = await env.permission();
  const granted = current.granted || (current.canAskAgain && (await env.requestPermission()));
  if (!granted) return "denied";
  const token = await env.expoToken(env.projectId);
  await env.register({ token, platform: env.platform, language });
  await env.saveToken(token);
  return "registered";
}

function projectId(): string | null {
  const fromConfig = (Constants.expoConfig?.extra as { eas?: { projectId?: unknown } } | undefined)?.eas?.projectId;
  const id = typeof fromConfig === "string" ? fromConfig : Constants.easConfig?.projectId;
  return id ?? null;
}

/** The real phone: expo-notifications, expo-device and the `device.register` command. */
export function phonePushEnv(channelName: string): PushEnv {
  return {
    isDevice: Device.isDevice,
    platform: Platform.OS,
    projectId: projectId(),
    ensureChannel: async () => {
      if (Platform.OS !== "android") return;
      await Notifications.setNotificationChannelAsync(PUSH_CHANNEL_ID, {
        name: channelName,
        importance: Notifications.AndroidImportance.HIGH,
      });
    },
    permission: async () => {
      const p = await Notifications.getPermissionsAsync();
      return { granted: p.granted, canAskAgain: p.canAskAgain };
    },
    requestPermission: async () => (await Notifications.requestPermissionsAsync()).granted,
    expoToken: async (id) => (await Notifications.getExpoPushTokenAsync({ projectId: id })).data,
    register: async (device) => {
      await run({ type: "device.register", ...device });
    },
    saveToken: (token) => AsyncStorage.setItem(TOKEN_KEY, token),
  };
}

/** Sign-out: stop pushes to this phone for this member. Best effort: signing out must not fail on it. */
export async function forgetPushDevice(): Promise<void> {
  try {
    const token = await AsyncStorage.getItem(TOKEN_KEY);
    if (!token) return;
    await run({ type: "device.unregister", token });
    await AsyncStorage.removeItem(TOKEN_KEY);
  } catch {
    // the server drops the device anyway when Expo reports it gone, or when another member registers it
  }
}

/** Pushes received while the app is open are still shown as banners. */
export function showPushesInForeground(): void {
  Notifications.setNotificationHandler({
    handleNotification: () =>
      Promise.resolve({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}
