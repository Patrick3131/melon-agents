import { defineHook } from "eve/hooks";
import { delivery } from "eve/events";
import { installations } from "../../src/installation";
import { workbenchMode } from "../../src/config";
import { registerConversation } from "../../src/store";

export default defineHook({
  events: {
    async "delivery.consumed"(event, ctx) {
      if (ctx.session.parent || workbenchMode() !== "local") return;
      try {
        const auth = ctx.session.auth.current;
        const source = auth?.attributes.delegationSource;
        if (source === "MCP" || source === "A2A") {
          const entry = installations.find(i => i.delegation && i.agent.eve?.mount === auth?.attributes.melonMount);
          if (entry) await registerConversation(entry.agent.definition.id, ctx.session.id, source);
          return;
        }
        const d = delivery(ctx.view, event.data.deliveryId);
        if (
          !d?.source ||
          !("channel" in d.source) ||
          d.source.hook ||
          d.source.scheduleId ||
          d.reply ||
          !d.parts?.length ||
          !d.startedAt ||
          d.principal?.type !== "user"
        )
          return;
        const matches = installations.flatMap(({ agent, conversations }) => {
          const address = conversations?.identify?.(ctx.session);
          return address && conversations?.describe?.(address)
            ? [{ agent: agent.definition.id, address }]
            : [];
        });
        if (matches.length !== 1) return;
        const { agent, address } = matches[0]!;
        await registerConversation(agent, ctx.session.id, address, d.startedAt);
      } catch {
        console.warn("Could not index a channel conversation");
      }
    },
  },
});
