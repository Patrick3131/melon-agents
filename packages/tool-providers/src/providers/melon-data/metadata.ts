import { nativeSchema } from "../../schema";

// Pi injects namespace and prompt guidance separately. Eve receives one description.
export type DataTool<T extends object = object> = {
  parameters: T;
  name: string;
  description: string;
  namespace?: { instructions?: string };
  promptSnippet?: string;
  promptGuidelines?: readonly string[];
};

export function dataToolMetadata(tool: DataTool, parameters: object = tool.parameters) {
  const scope = tool.namespace?.instructions?.trim();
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
