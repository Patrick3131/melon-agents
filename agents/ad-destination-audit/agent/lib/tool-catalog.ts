import { shopifyCapability } from "./shopify";
import type { Capability, ToolCatalog } from "@melon/agent-contract";
import { targetCapability } from "./coordinate";
import { auditWebTools } from "./evidence";
import { type NativeWebTool, withWebTools } from "@melon/tool-providers/web";

export function providerCapabilities(tools: NativeWebTool[]): Capability[] {
  const available = tools.some((tool) => tool.name === shopifyCapability.name)
    ? tools
    : [...tools, shopifyCapability];
  return available.map(targetCapability).map(({ name, description, inputSchema }) => ({
    name,
    description,
    schema: inputSchema,
    roleIds: ["lead", "delegate"],
  }));
}

export async function auditProviderTools(signal: AbortSignal): Promise<ToolCatalog> {
  try {
    return await withWebTools(
      "catalog",
      async (tools) => {
        const web = auditWebTools(tools);
        const live = web.some((tool) => tool.name === "inspect_page");
        return {
          tools: providerCapabilities(web),
          notices: live
            ? [
                "The synthetic example uses only the built-in tools. Live checks depend on the page and provider.",
              ]
            : ["Only the example pages have a configured inspector."],
        };
      },
      undefined,
      signal,
    );
  } catch {
    return {
      tools: [],
      notices: ["Web tool schemas are unavailable. Check the provider connection."],
    };
  }
}
