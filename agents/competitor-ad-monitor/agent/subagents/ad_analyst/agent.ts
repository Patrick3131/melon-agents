import { defineAgent, defineDynamic } from "eve";
import { delegatedSelection } from "@melon/agent-runtime";
import { models } from "../../../config";
import { access } from "../../lib/access";
import { analystRole } from "../../lib/prompt";

export default defineDynamic((ctx) =>
  access(ctx.session, true) && !ctx.session.schedule
    ? defineAgent({
        description: analystRole.description,
        ...delegatedSelection(ctx.model.id, models.subagents.ad_analyst),
      })
    : null,
);
