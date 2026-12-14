import { randomUUID } from "node:crypto";
import { defineHook } from "eve/hooks";
import { delivery } from "eve/events";
import { installations } from "../../src/installation";
import { workbenchMode } from "../../src/config";
import { sql } from "../../src/store";

export default defineHook({
  events: {
    async "delivery.consumed"(event, ctx) {
      if (ctx.session.parent || workbenchMode() !== "local") return;
      try {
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
          const address = conversations?.identify(ctx.session);
          return address && conversations?.describe(address)
            ? [{ agent: agent.definition.id, address }]
            : [];
        });
        if (matches.length !== 1) return;
        const { agent, address } = matches[0]!;
        await sql(
          `INSERT INTO melon_channel_sessions(id,agent,session_id,address,updated)
          VALUES ($1,$2,$3,$4,$5) ON CONFLICT(agent,session_id) DO UPDATE
          SET updated=excluded.updated WHERE excluded.updated > melon_channel_sessions.updated`,
          [randomUUID(), agent, ctx.session.id, address, d.startedAt],
        );
      } catch {
        console.warn("Could not index a channel conversation");
      }
    },
  },
});
