import { explore } from "../agent/lib/explore";
import { dataset, loadRuns } from "../agent/lib/dataset";
import { briefFiles, prepare } from "./eve/brief";
import type { Query } from "@melon/agent-runtime/host";
import { changeSchedule } from "../agent/lib/timing";
import { adwatchConfig } from "../config";
import { directChild, type Analyst, type Host, type Session } from "../agent/extension";
import { briefDocument, capabilities, key } from "../agent/lib/capabilities";
import { check, edit, live } from "../agent/lib/check";
import { handoff, type Delivery, type Job, type Settings } from "../agent/lib/store";
import { checkReport, overview, report } from "../agent/lib/evidence";
import { authorize } from "./access";

import { installationDB } from "./db";
export { installationDB };
export function status(s: Settings) {
  const { country, watches, schedule, revision, previous } = s;
  const cfg = adwatchConfig();
  const ready = !!cfg.notify && cfg.enabled && s.destination === cfg.notify && watches.length > 0;
  return {
    country,
    watches: watches.map((w) => ({ ...w, key: key(w) })),
    schedule,
    revision,
    previous,
    providerConfigured: cfg.enabled,
    destination: cfg.notify,
    active: ready && !!schedule?.next,
    next: ready && schedule?.next ? new Date(schedule.next).toISOString() : null,
  };
}
export function service(
  sql: Query,
  runtime = live,
  openBrief: typeof briefFiles = briefFiles,
): Host & { analyst: Analyst } {
  const db = installationDB(sql);
  function grant(session: Session, interactive = false) {
    const access = authorize(session);
    if (!access || session.parent || (interactive && access.digest)) throw Error("Access denied");
    return access;
  }
  function analystGrant(session: Session) {
    const access = authorize(session);
    if (!directChild(session) || !access || access.digest) throw Error("Access denied");
    return access;
  }
  async function focus(check: () => void, body?: string, revision?: string | null) {
    check();
    const files = openBrief(check);
    await prepare(db, files);
    const path = briefDocument.file;
    if (body !== undefined) {
      if (revision === undefined || body.length > briefDocument.maxLength)
        throw Error("Check focus revision and length");
      const saved = await files.save({ path, body, parent: revision });
      return { body: saved.body, revision: saved.revision };
    }
    const current = await files.read(path).catch((error) => {
      if (error.status === 404) return { body: "", revision: null };
      throw error;
    });
    check();
    return { body: current.body, revision: current.revision };
  }
  function evidence(allowedFor: typeof grant): Analyst {
    return {
      async readFocus(session) {
        return focus(() => allowedFor(session));
      },
      async explore(session, request, signal) {
        const allowed = () => allowedFor(session, true).enabled;
        if (!allowed()) throw Error("Configure Discovery first");
        return explore(db, capabilities.ad_library.inputSchema.parse(request), signal, allowed, runtime);
      },
      async exportRuns(session, request) {
        allowedFor(session, true);
        const input = capabilities.results.inputSchema.parse(request);
        if (input.section !== "export") throw Error("Choose export");
        const runs = await loadRuns(db, input);
        allowedFor(session, true);
        return dataset(runs);
      },
      async results(session, input) {
        const { digest } = allowedFor(session);
        if (input.section === "export") throw Error("Use interactive export");
        const offset = input.offset ?? 0;
        if (digest && (input.section === "history" || (input.run && input.run !== digest)))
          throw Error("Outside scheduled run");
        if (input.section === "history") return db.history(offset);
        const job = digest ? undefined : await db.get<Job>("collector");
        const settings = digest
          ? undefined
          : {
              ...status(await db.settings()),
              lastUsable: job?.history.good,
              failedWatches: job?.history.failures,
            };
        const id = digest ?? input.run;
        const run = id ? await db.run(id) : job?.last;
        if (!run) return { settings, message: "No saved check" };
        const delivery = digest ? undefined : await db.get<Delivery>("pending:" + run.id);
        return {
          settings,
          ...overview(run),
          handoff: handoff(delivery),
          ...report(run, input),
        };
      },
    };
  }
  const { readFocus, ...reads } = evidence(grant);
  return {
    authorize,
    ...reads,
    analyst: evidence(analystGrant),
    async focus(session, body, revision) {
      if (body === undefined) return readFocus(session);
      return focus(() => grant(session, true), body, revision);
    },
    async manage(session, request, signal) {
      const access = grant(session, true);
      const input = capabilities.manage.inputSchema.parse(request);
      if (input.action === "edit" || input.action === "undo") {
        if (input.add?.some((w) => w.company) && !access.enabled) throw Error("Configure Discovery first");
        const { settings, unresolved, unchanged } = await edit(
          db,
          input,
          signal,
          () => !!grant(session, true),
          runtime,
        );
        return { ...status(settings), unresolved, unchanged, firstSearches: settings.watches.length };
      }
      if (!access.enabled) throw Error("Configure Discovery first");
      const run = await check(db, await db.settings(), () => !!grant(session, true).enabled, signal, {
        runtime,
        fresh: true,
        retry: input.action === "retry" ? input.watch : undefined,
      });
      return checkReport(run);
    },
    async schedule(session, input) {
      const access = grant(session, true);
      if (input.action === "list") return status(await db.settings());
      return status(await changeSchedule(db, input, access));
    },
  };
}
