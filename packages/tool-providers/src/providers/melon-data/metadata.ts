import { nativeSchema } from "../../schema";

// Pi injects namespace and prompt guidance separately. Eve receives one description.
export type PiTool<T extends object = object> = {
  parameters: T;
  name: string;
  description: string;
  namespace?: { instructions?: string };
  promptSnippet?: string;
  promptGuidelines?: readonly string[];
};

export function piToolMetadata(tool: PiTool, parameters: object = tool.parameters) {
  // Pi's crawl namespace describes its own approval flow. Eve owns authorization.
  const scope = tool.namespace?.instructions?.replace("Browser interaction requires approval.", "").trim();
  const lines = [
    tool.description,
    tool.promptSnippet,
    scope,
    ...(tool.promptGuidelines ?? []),
  ];
  return {
    name: tool.name,
    description: [...new Set(lines.filter(Boolean))].join(" "),
    inputSchema: nativeSchema(parameters),
  };
}
