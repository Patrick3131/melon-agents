import { analystDescription } from "../../lib/capabilities";
import { defineAgent, defineDynamic } from "eve";
import { access } from "../../lib/access";
export default defineDynamic((ctx) =>
  access(ctx.session) && !ctx.session.schedule
    ? defineAgent({
        model: ctx.model.id,
        description: analystDescription,
      })
    : null,
);
