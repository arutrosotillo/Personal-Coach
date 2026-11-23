import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    // Build de producción que levantan los E2E offline (NEXT_DIST_DIR).
    ".next-e2e/**",
    // Build local para reproducir fallos de producción.
    ".next-repro/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Scratch local de QA/depuración (gitignored, y fuera del tsconfig).
    "tmp-*.ts",
  ]),
]);

export default eslintConfig;
