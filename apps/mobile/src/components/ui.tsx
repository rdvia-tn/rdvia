import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

/** Same palette as the dashboard (apps/dashboard/src/app.css). */
export const colors = {
  brand: "#0f766e",
  brandDark: "#0b5e58",
  brandSoft: "#e6f2f1",
  text: "#0f172a",
  muted: "#475569",
  border: "#e2e8f0",
  surface: "#ffffff",
  background: "#f8fafc",
  warnBg: "#fffbeb",
  warnBorder: "#fde68a",
  warnText: "#78350f",
  errorBg: "#fef2f2",
  errorText: "#991b1b",
} as const;

export function Centered({ children }: { children: ReactNode }) {
  return <View style={styles.centered}>{children}</View>;
}

export function Loading() {
  return (
    <Centered>
      <ActivityIndicator color={colors.brand} />
    </Centered>
  );
}

export function Button({
  label,
  onPress,
  variant = "primary",
  disabled = false,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "danger";
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        variant === "primary" && styles.primary,
        variant === "secondary" && styles.secondary,
        variant === "danger" && styles.danger,
        (pressed || disabled) && styles.dimmed,
        style,
      ]}
    >
      <Text style={[styles.buttonText, variant === "primary" ? styles.onBrand : styles.onSurface]}>{label}</Text>
    </Pressable>
  );
}

export function Banner({ children, tone = "warn" }: { children: ReactNode; tone?: "warn" | "error" }) {
  return (
    <View accessibilityRole="alert" style={[styles.banner, tone === "error" ? styles.bannerError : styles.bannerWarn]}>
      <Text style={tone === "error" ? styles.bannerErrorText : styles.bannerWarnText}>{children}</Text>
    </View>
  );
}

export function Muted({ children }: { children: ReactNode }) {
  return <Text style={styles.muted}>{children}</Text>;
}

export const styles = StyleSheet.create({
  centered: { flex: 1, alignItems: "center", justifyContent: "center", gap: 16, padding: 24 },
  screen: { flex: 1, backgroundColor: colors.background },
  button: { borderRadius: 10, paddingVertical: 12, paddingHorizontal: 16, alignItems: "center" },
  primary: { backgroundColor: colors.brand },
  secondary: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  danger: { backgroundColor: colors.errorBg, borderWidth: 1, borderColor: "#fecaca" },
  dimmed: { opacity: 0.6 },
  buttonText: { fontSize: 16, fontWeight: "600" },
  onBrand: { color: "#ffffff" },
  onSurface: { color: colors.text },
  banner: { borderRadius: 10, borderWidth: 1, padding: 12 },
  bannerWarn: { backgroundColor: colors.warnBg, borderColor: colors.warnBorder },
  bannerError: { backgroundColor: colors.errorBg, borderColor: "#fecaca" },
  bannerWarnText: { color: colors.warnText, textAlign: "auto" },
  bannerErrorText: { color: colors.errorText, textAlign: "auto" },
  muted: { color: colors.muted, fontSize: 14, textAlign: "auto" },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    gap: 6,
  },
  title: { fontSize: 18, fontWeight: "700", color: colors.text, textAlign: "auto" },
  body: { fontSize: 16, color: colors.text, textAlign: "auto" },
  label: { fontSize: 14, fontWeight: "600", color: colors.text, textAlign: "auto" },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    backgroundColor: colors.surface,
    color: colors.text,
  },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  badge: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, alignSelf: "flex-start" },
});
