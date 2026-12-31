import { defineTool, offloadContent } from "eve/tools";
import { formatReddit, redditDefinition, fetchReddit } from "@melonlabs/melon-data";
import { nativeSchema } from "../../schema";
import { serviceOrigin } from "../../config";
import { dataToolMetadata } from "./metadata";

export function redditTool(discoveryUrl: string) {
  const { description, inputSchema } = dataToolMetadata(redditDefinition);
  const env = { DISCOVERY_BASE_URL: serviceOrigin(discoveryUrl, "DISCOVERY_BASE_URL") };
  return defineTool({
    description,
    inputSchema,
    outputSchema: nativeSchema(redditDefinition.outputSchema),
    execute: (input, ctx) => fetchReddit(input as Parameters<typeof fetchReddit>[0], ctx.abortSignal, { env }),
    toModelOutput: offloadContent({
      fallback: "summary",
      toModelOutput: output => ({ type: "text", value: formatReddit(output as Parameters<typeof formatReddit>[0]) }),
    }),
  });
}
