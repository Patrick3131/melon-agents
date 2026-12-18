import { defineAgent } from "eve";
import { defineDynamic } from "eve/models";
import { selectModel } from "@melon/agent-runtime";
import { models } from "../../config";

// Test judgment on supplied evidence without mounting Slack, storage or provider tools.
export default defineAgent({
  model: defineDynamic((ctx) => selectModel(ctx.session.id, models.lead)),
  defaultTools: false,
});
