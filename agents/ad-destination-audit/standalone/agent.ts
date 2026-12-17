import { defineAgent } from "eve";
import { defineDynamic } from "eve/models";
import { models } from "../config";
import { selectModel, sessionHistory } from "@melon/agent-runtime";

export default defineAgent({
  experimental: { workflow: sessionHistory },
  model: defineDynamic(ctx => selectModel(ctx.session.id, models.lead)),
  defaultTools: false,
});
