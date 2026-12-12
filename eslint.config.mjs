import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      // La capa de datos es la única que puede hablar con Supabase.
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@supabase/*"],
              message:
                "Importa Supabase solo desde lib/supabase o lib/repositories (capa de datos aislada).",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["lib/supabase/**", "lib/repositories/**", "lib/auth/**", "tests/integration/**"],
    rules: { "no-restricted-imports": "off" },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "lib/db/database.types.ts"]),
]);

export default eslintConfig;
