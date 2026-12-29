import { defineAgent } from "eve";
import { defineDynamic } from "eve/models";
import { investigatorOptions, models } from "../../../config";
import { selectModel, sessionHistory } from "@melon/agent-runtime";

export default defineAgent({
  experimental: { workflow: sessionHistory },
  model: defineDynamic(ctx => selectModel(ctx.session.id, models.subagents.investigator ?? models.lead)),
  ...investigatorOptions,
  defaultTools: false,
  description:
    "Investigate assigned ad destinations, verify offer terms and save findings with target-specific receipts.",
});
