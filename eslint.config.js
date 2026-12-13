import js from "@eslint/js"
import pluginVue from "eslint-plugin-vue"
import { defineConfigWithVueTs, vueTsConfigs } from "@vue/eslint-config-typescript"
import stylistic from "@stylistic/eslint-plugin"

// Everything we lint: TypeScript sources and Vue single-file components.
const sourceGlobs = ["**/*.{ts,mts,tsx,vue}"]

// Build output, dependencies, static assets, tests and this file itself stay out of lint.
const skippedPaths = [
  "**/dist/**",
  "**/dist-firefox/**",
  "**/node_modules/**",
  "**/public/**",
  "**/tests/**",
  "**/coverage/**",
  "eslint.config.js",
]

// Project-wide rule choices layered on top of the shared presets.
const projectRules = {
  "vue/multi-word-component-names": "off",
  "vue/no-unused-vars": "warn",
  "@typescript-eslint/no-explicit-any": "warn",
  "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
  // Logging goes through createLogger(); see the two carve-outs below.
  "no-console": "error",
  "no-case-declarations": "error",
  "no-fallthrough": "error",
}

// Formatting preferences that differ from @stylistic's recommended preset.
const formattingRules = {
  "@stylistic/indent": ["warn", 2],
  "@stylistic/quotes": ["warn", "double", { avoidEscape: true }],
  "@stylistic/no-trailing-spaces": ["warn", { skipBlankLines: false }],
  "@stylistic/brace-style": "off",
  "@stylistic/arrow-parens": "off",
  "@stylistic/operator-linebreak": "off",
}

// Bare numbers should get a name, apart from the trivial ones.
const magicNumberRule = [
  "warn",
  {
    ignore: [-1, 0, 1],
    ignoreArrayIndexes: true,
    ignoreDefaultValues: true,
    enforceConst: false,
  },
]

export default defineConfigWithVueTs(
  js.configs.recommended,
  { name: "isnap/sources", files: sourceGlobs },
  { name: "isnap/skipped", ignores: skippedPaths },
  ...pluginVue.configs["flat/essential"],
  vueTsConfigs.recommended,
  stylistic.configs.recommended,
  { name: "isnap/rules", rules: projectRules },
  {
    // The logger is the single module that may call console.* directly.
    name: "isnap/logger-console",
    files: ["src/utils/logger.ts"],
    rules: { "no-console": "off" },
  },
  {
    // A standalone Node script run after the build; it reports via console.
    name: "isnap/node-scripts",
    files: ["firefox-patch.js"],
    languageOptions: {
      globals: { console: "readonly", process: "readonly" },
    },
    rules: { "no-console": "off" },
  },
  {
    name: "isnap/style",
    plugins: { "@stylistic": stylistic },
    rules: { ...formattingRules, "no-magic-numbers": magicNumberRule },
  },
  {
    // Naming numeric values is exactly what src/constants is for.
    name: "isnap/constants",
    files: ["src/constants/**"],
    rules: { "no-magic-numbers": "off" },
  },
)
