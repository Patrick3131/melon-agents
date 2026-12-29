import { byHandler } from "./rules.mjs";
import ts from "typescript-eslint";

const oneToolPerFile = {
  meta: {
    messages: {
      multiple: byHandler.oneToolPerFile.requirement,
      description: "Describe what this tool does and any side effects.",
    },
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
        const [options] = node.arguments;
        // A spread or a factory can supply a description at runtime. Inspect
        // those in the mounted catalog instead of guessing at their values.
        if (options?.type === "ObjectExpression") {
          const description = options.properties.findLast(p => p.type === "Property"
            && (p.key.name === "description" || p.key.value === "description"));
          const value = description?.value;
          if ((!description && !options.properties.some(p => p.type === "SpreadElement" || p.computed))
            || (value?.type === "Literal" && (typeof value.value !== "string" || !value.value.trim())))
            context.report({ node: options, messageId: "description" });
        }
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
    ignores: [...byHandler.environmentAccess.options.allowed, "**/tests/**", "**/*.test.*", "**/scripts/**"],
    rules: {
      "no-restricted-properties": ["error", {
        object: "process", property: "env",
        message: byHandler.environmentAccess.requirement,
      }],
    },
  },
  {
    plugins: { melon: { rules: { "one-tool-per-file": oneToolPerFile } } },
    rules: { "melon/one-tool-per-file": "error" },
  },
);
