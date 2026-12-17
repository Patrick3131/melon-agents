import { delegatedModel } from "@melon/agent-runtime";
import { models } from "../../../config";
import { analystDescription } from "../../lib/capabilities";
import { defineAgent, defineDynamic } from "eve";
import { access } from "../../lib/access";
export default defineDynamic((ctx) =>
  access(ctx.session) && !ctx.session.schedule
    ? defineAgent({
        model: delegatedModel(ctx.model.id, models.subagents.post_analyst),
        description: analystDescription,
      })
    : null,
);
