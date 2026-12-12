import { exampleAds, withExamplePages } from "../../examples/pages";
import type { Capability, ToolCatalog } from "@melon/agent-contract";
import { adLibraryToolSchemas } from "@melon/tool-providers/ad-library";
import { auditWebTools } from "./evidence";
import { withWebTools } from "@melon/tool-providers/web";

function schemas(tools: { name: string; description: string; inputSchema: Record<string, unknown> }[]): Capability[] {
  return tools.map(({ name, description, inputSchema }) => ({ name, description, schema: inputSchema }));
}

export async function auditProviderTools(signal: AbortSignal): Promise<ToolCatalog> {
  const groups = await Promise.allSettled([
    adLibraryToolSchemas(signal).then(schemas),
    withWebTools("catalog", async (tools) => {
      const selected = auditWebTools(tools);
      return schemas(selected.some(tool => tool.name === "inspect_page")
        ? selected : withExamplePages(exampleAds[0].url, selected));
    }, undefined, signal),
  ]);
  const result: ToolCatalog = { tools: [], notices: [] };
  const names = ["ad-library", "web"];
  for (const [index, group] of groups.entries()) {
    if (group.status === "fulfilled" && group.value.length) result.tools.push(...group.value);
    else result.notices.push(`No ${names[index]} tool schemas available. Check the provider configuration and connection.`);
  }
  return result;
}
