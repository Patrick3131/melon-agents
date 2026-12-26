import { behaviors } from "./system";
import { defineAgent } from "@melon/agent-contract";
import { selectedModelId } from "@melon/agent-runtime";
import { webCapabilities } from "@melon/agent-runtime/web-tools";
import read_file from "eve/tools/read_file";
import { z } from "zod";
import task from "./agent/lib/task";
import { models, mount } from "./config";
import example from "./examples/input.json";

export default defineAgent({
  meta: {
    behaviors,
    id: "web-researcher",
    name: "Web Researcher",
    workspace: false,
    channelOnly: { channel: "Dashboard", examples: [example.message] },
    version: "0.1.1",
    description: "Investigate public questions, verify claims and return original sources and evidence gaps.",
    instructions: task.content,
    capabilities: webCapabilities("coordinator"),
  },
  selectedModel: selectedModelId,
  eve: {
    models, mount,
    lead: { name: "Web Researcher", systemInstructions: task.content },
    dynamicTools: { read_file: { read_file } },
  },
  input: z.strictObject({ message: z.string().trim().min(1) }),
  output: z.string().min(1),
  example,
});
