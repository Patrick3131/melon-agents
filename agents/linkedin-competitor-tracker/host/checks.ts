import type { Query } from "@melon/agent-runtime/host";
import { linkedinSource } from "@melon/tool-providers/linkedin";
import { monitor, installationScope, type Run } from "../agent/lib/monitor";
import { trackerConfig } from "./config";

type Send = (team: string, channel: string, run: string) => Promise<void>;

export async function checkDue(sql: Query, send: Send, source = linkedinSource()) {
  const { team, notify: channel, enabled, botToken, signingSecret } = trackerConfig();
  if (!team || !channel || !enabled || !botToken || !signingSecret) return;
  const db = monitor(sql, installationScope);
  const settings = await db.settings();
  const due = settings.schedule?.next;
  if (!due || due > Date.now()) return;
  const allowed = () => {
    const cfg = trackerConfig();
    return (
      cfg.enabled &&
      cfg.team === team &&
      cfg.notify === channel &&
      !!cfg.botToken &&
      !!cfg.signingSecret
    );
  };
  const id = "scheduled-" + due;
  // A retry can reuse a committed check if Slack delivery failed.
  const previous = await db.latestRun(id);
  const run = (await db.rows<Run>("run", id))[0] ?? (await db.refresh(source, allowed, due));
  if (!run || !allowed() || (await db.settings()).schedule?.next !== due) return;
  const alert = run.issues.some(
    (issue) =>
      !previous?.issues.includes(issue) || !/coverage limited|Limited post coverage/.test(issue),
  );
  if (run.events || run.posts || alert) await send(team, channel, run.id);
  await db.advance(settings);
}
