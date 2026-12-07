import { LANGUAGES } from "@rdvia/shared";
import { useTranslation } from "react-i18next";
import { Pressable, Text, View } from "react-native";
import { currentLanguage, setLanguage } from "../lib/i18n";
import { colors, styles } from "./ui";

/** The three app languages, each written in itself. */
export function LanguagePicker() {
  const { t } = useTranslation();
  const current = currentLanguage();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={t("mobile.settings.language")} style={styles.row}>
      {LANGUAGES.map((lang) => {
        const selected = lang === current;
        return (
          <Pressable
            key={lang}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            onPress={() => void setLanguage(lang)}
            style={{
              flex: 1,
              paddingVertical: 10,
              borderRadius: 10,
              borderWidth: 1,
              alignItems: "center",
              borderColor: selected ? colors.brand : colors.border,
              backgroundColor: selected ? colors.brandSoft : colors.surface,
            }}
          >
            <Text style={{ color: colors.text, fontWeight: selected ? "700" : "400" }}>{t(`languages.${lang}`)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
