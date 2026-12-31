import { defineTool, offloadContent, type DynamicToolSet } from "eve/tools";
import { providerConfig } from "./config";
import { selectedMonidTools } from "./research";
import { melonAdLibraryTool } from "./providers/melon-data/ad-library";
import { melonWebTools } from "./providers/melon-data/web";

export function providerTools(
  config = providerConfig(),
): DynamicToolSet | null {
  const tools: Record<string, DynamicToolSet[string]> = {
    ...(config.adProvider === "melon-data" && melonAdLibraryTool(config)),
    ...(config.webProvider === "melon-data" && melonWebTools(config)),
  };
  if (config.monidKey)
    for (const tool of selectedMonidTools(config)) {
      tools[tool.name] = defineTool({
        description: tool.description,
        inputSchema: tool.inputSchema,
        toModelOutput: offloadContent({ fallback: "summary" }),
        execute: (input, ctx) =>
          tool.run(input as Record<string, unknown>, ctx.abortSignal),
      });
    }
  return Object.keys(tools).length ? tools : null;
}
