// ESLint flat config for the whole monorepo (api, web, shared, e2e).
// Run: npm run lint. Formatting is Prettier's job (eslint-config-prettier turns off style rules).
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import security from "eslint-plugin-security";
import prettier from "eslint-config-prettier";
import globals from "globals";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/dist-*/**",
      "**/build/**",
      "**/coverage/**",
      "**/playwright-report/**",
      "**/test-results/**",
      "apps/api/src/generated/**",
      "**/scratch*/**", // local, untracked experiments
      "**/*.cjs",
      "**/*.js",
      "**/*.mjs",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  security.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
      // Too noisy for indexed access on typed maps/arrays; kept as a hint.
      "security/detect-object-injection": "off",
      // Existing code uses `any` at a few boundaries (Prisma JSON, test doubles); flagged, not blocking.
      "@typescript-eslint/no-explicit-any": "warn",
      // `declare global { namespace Express { ... } }` augmentation is the standard Express pattern.
      "@typescript-eslint/no-namespace": ["error", { allowDeclarations: true }],
    },
  },
  {
    // The API lazily require()s Prisma-backed modules so fake-data mode never loads the DB client.
    files: ["apps/api/**/*.ts"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  {
    // Tests use "any" for test doubles and read fixtures / build regexes from variables on purpose.
    files: ["**/__tests__/**/*.ts", "**/*.test.{ts,tsx}", "apps/e2e/**/*.ts"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "security/detect-non-literal-fs-filename": "off",
      "security/detect-non-literal-regexp": "off",
      "security/detect-non-literal-require": "off",
      "security/detect-unsafe-regex": "off",
    },
  },
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
  prettier,
);
