const colors = "Use a color from src/ui/tokens.ts"

module.exports = {
  root: true,
  extends: ["@react-native"],
  ignorePatterns: ["node_modules/", "android/", "build/", "src/api/generated/", "coverage/"],
  rules: {
    "prettier/prettier": "off",
    "no-console": "error",
    "no-void": "off",
    "no-control-regex": "off",
    "no-bitwise": "off",
    "react/react-in-jsx-scope": "off",
    "react-native/no-inline-styles": "off",
    "@typescript-eslint/no-shadow": "off",
    "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    "react/no-unstable-nested-components": ["error", { allowAsProps: true }],
    "react-hooks/exhaustive-deps": "error",
  },
  overrides: [
    {
      files: ["src/**/*.ts", "src/**/*.tsx"],
      excludedFiles: [
        "src/ui/tokens.ts",
        "src/ui/color.ts",
        "src/ui/components/Mark.tsx",
        "src/ui/themes/**",
        "src/features/terminal/vt.ts",
        "src/dev/**",
      ],
      rules: {
        "no-restricted-syntax": [
          "error",
          { selector: "Literal[value=/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/]", message: colors },
          { selector: "Literal[value=/^rgba?\\(/]", message: colors },
        ],
      },
    },
    { files: ["scripts/**", "tools/**", "*.js"], rules: { "no-console": "off" } },
  ],
}
