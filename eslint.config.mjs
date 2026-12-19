// ESLint flat config for the whole monorepo.
import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig([
  globalIgnores([
    "**/node_modules/",
    "**/dist/",
    "**/coverage/",
    "**/.turbo/",
    "**/.expo/",
    "firebase.dev.json",
    "apps/landing/app/",
    ".claude/skills/", // vendored third-party agent skills, hash-pinned in skills-lock.json (also in .prettierignore)
  ]),

  // Landing page: vanilla browser JS, linted as written (never auto-fixed or reformatted, see apps/landing/CLAUDE.md).
  {
    files: ["apps/landing/*.js"],
    extends: [js.configs.recommended],
    languageOptions: { ecmaVersion: 2022, sourceType: "script", globals: { ...globals.browser } },
    rules: { "no-unused-vars": ["error", { caughtErrors: "none" }] }, // existing style: `catch (e) { /* ignore */ }`
  },
  {
    files: ["apps/landing/firebase-config.js", "apps/landing/firebase-client.js"],
    languageOptions: { sourceType: "module" },
  },

  // Node scripts and tests (plain JS).
  {
    files: ["**/*.cjs"],
    extends: [js.configs.recommended],
    languageOptions: { ecmaVersion: 2022, sourceType: "commonjs", globals: { ...globals.node } },
  },
  {
    files: ["**/*.mjs"],
    extends: [js.configs.recommended],
    languageOptions: { ecmaVersion: 2022, sourceType: "module", globals: { ...globals.node } },
  },

  // Scoped exceptions for existing code (kept as written in Phase 0).
  { files: ["apps/landing/scripts/check-i18n.cjs"], languageOptions: { globals: { window: "readonly" } } }, // loads i18n.js via a fake window
  { files: ["infra/scripts/export-waitlist.mjs"], rules: { "no-control-regex": "off" } }, // CSV formula-injection guard matches control chars on purpose

  // TypeScript: strict + type-aware rules.
  {
    files: ["**/*.ts", "**/*.tsx"],
    extends: [tseslint.configs.strictTypeChecked, tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },

  // Dashboard (React): hooks rules, including the React Compiler checks. Warnings fail CI like errors.
  {
    files: ["apps/dashboard/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat["recommended-latest"]],
    languageOptions: { globals: { ...globals.browser } },
    rules: { "react-hooks/exhaustive-deps": "error" },
  },

  // Mobile app (React Native, Expo): the same hooks rules; Jest globals in tests.
  {
    files: ["apps/mobile/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat["recommended-latest"]],
    rules: { "react-hooks/exhaustive-deps": "error" },
  },
  {
    files: ["apps/mobile/**/*.test.{ts,tsx}", "apps/mobile/jest.setup.ts"],
    languageOptions: { globals: { ...globals.jest } },
  },

  // Formatting is Prettier's job.
  prettier,
]);
