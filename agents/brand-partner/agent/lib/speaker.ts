import { deliveries } from "eve/events";
import { defineHook } from "eve/hooks";

export default defineHook({
  events: {
    "turn.started"(_, ctx) {
      // The session initiator can be the thread opener. Use this task's first delivery.
      const owner = deliveries(ctx.view)[0]?.principal;
      const caller = ctx.session.auth.current;
      if (owner && (owner.id !== caller?.principalId || owner.issuer !== caller.issuer))
        ctx.cancel("Start a fresh research task for this speaker.");
    },
  },
});
