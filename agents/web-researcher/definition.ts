import role from "./agent.generated.json";
import { behaviors } from "./system";
import { defineAgent } from "@melon/agent-contract";
import { selectedModelId } from "@melon/agent-runtime";
import { webCapabilities } from "@melon/agent-runtime/web-tools";
import { sandboxTools } from "@melon/agent-runtime/sandbox-tools";
import read_file from "eve/tools/read_file";
import { z } from "zod";
import task from "./agent/lib/task";
import { models, mount } from "./config";
import example from "./examples/input.json";

export default defineAgent({
  meta: {
    behaviors,
    id: "web-researcher",
    name: role.name,
    workspace: false,
    channelOnly: { channel: "Dashboard", examples: [example.message] },
    version: "0.1.5",
    description: role.description,
    instructions: task.content,
    capabilities: webCapabilities("coordinator"),
  },
  selectedModel: selectedModelId,
  eve: {
    models, mount,
    lead: { name: role.name, systemInstructions: task.content },
    dynamicTools: { read_file: { read_file }, bash: { bash: sandboxTools.bash } },
  },
  input: z.strictObject({ message: z.string().trim().min(1) }),
  output: z.string().min(1),
  example,
});
