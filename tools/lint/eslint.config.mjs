// 実行（リポジトリの根で）:
//   npm --prefix tools/lint install && npm --prefix tools/lint run lint
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    files: ["src/**/*.ts"],
    languageOptions: { parser: tseslint.parser },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      // modules の中身は index.js からだけ読み込む
      "no-restricted-imports": ["error", {
        patterns: [{ regex: "modules/[^/]+/(?!index\\.js$).+", message: "Import a module through its index.js" }],
      }],
    },
  },
  {
    files: ["src/modules/**/*.ts"],
    rules: {
      "@typescript-eslint/consistent-type-assertions": ["error", { assertionStyle: "never" }],
      "@typescript-eslint/no-non-null-assertion": "error",
      // 値の定義そのもの（const X = 100）は許し、使う場所の直書きは禁止する
      "@typescript-eslint/no-magic-numbers": ["error", { ignore: [0, 1, -1] }],
    },
  },
);
