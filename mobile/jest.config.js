module.exports = {
  preset: "@react-native/jest-preset",
  resolver: "<rootDir>/jest.resolver.js",
  moduleNameMapper: {
    "^lucide-react-native/icons/(.*)$": "<rootDir>/node_modules/lucide-react-native/dist/cjs/icons/$1.js",
    "^lucide-react-native$": "<rootDir>/node_modules/lucide-react-native/dist/cjs/lucide-react-native.js",
  },
  setupFiles: ["<rootDir>/__tests__/setup.ts"],
  testPathIgnorePatterns: ["/node_modules/", "/__tests__/setup.ts", "/__tests__/support/", "/android/"],
  transformIgnorePatterns: [
    "node_modules/(?!((jest-)?react-native|@react-native|@react-navigation|react-native-.*|@shopify|lowlight|devlop|highlight\\.js|@noble|lucide-react-native|test-renderer|@testing-library)/)",
  ],
}
