import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * Expo app config (https://docs.expo.dev/workflow/configuration/). Values that differ per Expo account come from the
 * environment at build time (see .env.example): EAS_PROJECT_ID is required for push tokens and EAS builds.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const projectId = process.env.EAS_PROJECT_ID;
  const owner = process.env.EXPO_OWNER;
  return {
    ...config,
    name: "Rdvia",
    slug: "rdvia",
    scheme: "rdvia",
    version: "0.1.0",
    orientation: "portrait",
    userInterfaceStyle: "light",
    ...(owner ? { owner } : {}),
    ios: {
      bundleIdentifier: process.env.APP_BUNDLE_ID ?? "tn.rdvia.app",
      supportsTablet: false,
      infoPlist: { ITSAppUsesNonExemptEncryption: false },
    },
    android: {
      package: process.env.APP_BUNDLE_ID ?? "tn.rdvia.app",
    },
    plugins: [
      "expo-router",
      "expo-localization",
      // Channel id = PUSH_CHANNEL_ID in @rdvia/shared: the functions send every push to it.
      ["expo-notifications", { color: "#0f766e", defaultChannel: "default" }],
    ],
    experiments: { typedRoutes: false },
    extra: projectId ? { eas: { projectId } } : {},
  };
};
