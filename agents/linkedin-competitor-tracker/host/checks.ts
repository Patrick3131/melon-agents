import { allowedThread } from "@melon/agent-runtime/slack-schedules";
import { runDue } from "@melon/agent-runtime/schedules";
import type { Query } from "@melon/agent-runtime/host";
import { linkedinSource } from "@melon/tool-providers/linkedin";
import { monitor, installationScope, type Run } from "../agent/lib/monitor";
import { trackerConfig } from "../config";

type Send = (team: string, channel: string, run: string, thread?: string) => Promise<void>;

export async function checkDue(sql: Query, send: Send, source = linkedinSource()) {
  const { team, notify: channel, enabled } = trackerConfig();
  if (!team || !channel || !enabled) return;
  const db = monitor(sql, installationScope);
  const allowed = () => {
    const cfg = trackerConfig();
    return cfg.enabled && cfg.team === team && cfg.notify === channel;
  };
  return runDue({
    settings: db.settings,
    authorized: allowed,
    saved: async id => (await db.rows<Run>("run", id))[0],
    collect: due => db.refresh(source, allowed, due),
    async deliver(run, once, settings) {
      const previous = await db.latestRun(run.id);
      const alert = run.issues.some(issue =>
        !previous?.issues.includes(issue) || !/coverage limited|Limited post coverage/.test(issue));
      const origin = once ? settings.once?.origin : undefined;
      if (origin && !(await allowedThread(trackerConfig(), origin))) {
        const warning = "Slack notification skipped because the original thread is no longer available.";
        if (!run.issues.includes(warning))
          await db.save("run", run.id, { ...run, issues: [...run.issues, warning] }, Date.parse(run.checkedAt));
        return;
      }
      if (once || run.events || run.posts || alert) await send(team, channel, run.id, origin?.thread);
    },
    advance: db.advance,
  });
}
