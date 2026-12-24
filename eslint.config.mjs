import ts from "typescript-eslint";
import hooks from "eslint-plugin-react-hooks";
export default [
  {
    files: ["server/**/*.ts", "web/src/**/*.{ts,tsx}", "tests/**/*.ts"],
    languageOptions: {
      parser: ts.parser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { "@typescript-eslint": ts.plugin, "react-hooks": hooks },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "react-hooks/rules-of-hooks": "error",
      "no-debugger": "error",
      "no-constant-condition": "error",
      "no-unreachable": "error",
      "no-dupe-keys": "error",
      "no-async-promise-executor": "error",
      "no-self-assign": "error",
      "no-duplicate-case": "error",
      "no-fallthrough": "error",
    },
  },
];
