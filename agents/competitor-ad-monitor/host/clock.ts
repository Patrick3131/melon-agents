import { afterOccurrence, occurrenceId, runDue } from "@melon/agent-runtime/schedules";
import type { Query } from "@melon/agent-runtime/host";
import { check, live } from "../agent/lib/check";
import type { Run } from "../agent/lib/collector";
import { adwatchConfig } from "../config";
import { Busy, type Delivery } from "../agent/lib/store";
import { installationDB } from "./db";

type Send = (team: string, channel: string, id: string) => Promise<void>;
export async function tick(sql: Query, send: Send, runtime = live) {
  const { team, notify } = adwatchConfig();
  if (!team || !notify) return;
  const db = installationDB(sql);
  const settings = await db.settings();
  function authorized() {
    const cfg = adwatchConfig();
    return cfg.enabled && cfg.team === team && cfg.notify === notify && settings.destination === notify;
  }
  if (!authorized()) return;
  await runDue({
    settings: db.settings,
    authorized,
    saved: db.run,
    collect: (due) =>
      settings.schedule?.next === due
        ? check(db, settings, authorized, new AbortController().signal, { id: occurrenceId(due), runtime })
        : Promise.resolve(undefined),
    async deliver(run: Run) {
      if (
        run.changes.length ||
        run.alerts.length ||
        run.candidates.some((c) => !run.baseline.includes(c.watch))
      )
        await db.add("pending:" + run.id, { run: run.id, notify, attempts: 0 });
    },
    async advance(current) {
      await db.change((s) => {
        if (s.schedule?.next !== current.schedule?.next) throw Error("Schedule changed");
        s.schedule = afterOccurrence(s, current.schedule!.next!).schedule;
      });
    },
  }).catch((error) => {
    // A previous minute can still be collecting. Its lease owns the occurrence.
    if (!(error instanceof Busy)) throw error;
  });
  const [pending] = await db.pending();
  if (!pending) return;
  const id = String(pending.id);
  await db
    .locked<Delivery, void>(id, { run: "", notify: "", attempts: 0 }, async (item, save) => {
      const latest = await db.settings();
      if (!latest.schedule?.next || latest.destination !== notify || !authorized()) return;
      // Another tick may have selected this row before its retry was deferred.
      if (item.accepted || item.failed || (item.retryAt ?? 0) > Date.now()) return;
      if (item.notify !== notify) {
        item.failed = true;
        return save(Number.MAX_SAFE_INTEGER);
      }
      item.attempts++;
      // Reserve the next attempt before I/O so even a crash yields to newer digests.
      item.retryAt = Date.now() + 60_000 * 2 ** Math.min(item.attempts - 1, 5);
      await save(item.retryAt);
      try {
        await send(team, notify, item.run);
        item.accepted = true;
      } catch (error) {
        if (item.attempts >= 6) {
          item.failed = true;
          delete item.retryAt;
          await save(Number.MAX_SAFE_INTEGER);
        }
        throw error;
      }
      delete item.retryAt;
      await save(Number.MAX_SAFE_INTEGER);
    })
    .catch((error) => {
      if (!(error instanceof Busy)) throw error;
    });
}
