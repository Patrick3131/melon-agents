import ts from "typescript-eslint";

const oneToolPerFile = {
  meta: {
    messages: { multiple: "Move this Eve tool definition to its own file in the owning tools/ directory." },
  },
  create(context) {
    const definitions = new Set(["defineTool", "defineWorkflowTool"]);
    const names = new Set(definitions);
    let seen = false;
    return {
      ImportSpecifier(node) {
        if (definitions.has(node.imported.name)) names.add(node.local.name);
      },
      CallExpression(node) {
        const { callee } = node;
        const isTool = callee.type === "Identifier" && names.has(callee.name)
          || callee.type === "MemberExpression" && definitions.has(callee.property.name);
        if (!isTool) return;
        if (seen) context.report({ node: callee, messageId: "multiple" });
        seen = true;
      },
    };
  },
};

export default ts.config(
  {
    ignores: [
      "**/.output/**",
      "**/dist/**",
      "**/.eve/**",
      "**/.eve-extension-build-*/**",
      "**/.eve-host-*/**",
      "**/.next/**",
      "**/.turbo/**",
      "**/next-env.d.ts",
    ],
  },
  ...ts.configs.recommended,
  {
    files: ["**/*.{ts,tsx,js,mjs,mts,cts,cjs}"],
    ignores: ["**/config.*", "**/*.config.*", "**/tests/**", "**/*.test.*", "**/scripts/**"],
    rules: {
      "no-restricted-properties": ["error", {
        object: "process", property: "env",
        message: "Read environment variables in the owning config.ts and export named settings.",
      }],
    },
  },
  {
    plugins: { melon: { rules: { "one-tool-per-file": oneToolPerFile } } },
    rules: { "melon/one-tool-per-file": "error" },
  },
);
