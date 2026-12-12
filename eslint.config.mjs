import ts from "typescript-eslint";
export default ts.config(
  {
    ignores: [
      "**/.output/**",
      "**/dist/**",
      "**/.eve/**",
      "**/.next/**",
      "**/.turbo/**",
      "**/next-env.d.ts",
    ],
  },
  ...ts.configs.recommended,
);
