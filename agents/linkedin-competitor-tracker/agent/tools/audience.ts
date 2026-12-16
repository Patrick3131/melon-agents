import { screen } from "../lib/screen";
import { defineDynamic, defineTool, type DynamicToolSet } from "eve/tools";
import { audience } from "../lib/capabilities";
import { linkedinSource, linkedinUrl } from "@melon/tool-providers/linkedin";
import { access } from "../lib/access";

const people = defineTool({
  ...audience.people,
  async execute(input, ctx) {
    const grant = access(ctx.session);
    if (!grant) throw Error("Access denied");
    const report =
      input.statusOnly && !grant.digest
        ? await grant.db.status()
        : await grant.db.report({
            ...input,
            run: grant.digest ?? input.run,
          });
    return {
      ...report,
      notificationChannel: grant.notificationChannel,
      collection: !grant.enabled
        ? "Monid key missing"
        : !report.profiles.length
          ? "no profiles yet"
          : !report.schedule
            ? "manual only"
            : report.schedule.next === null
              ? "paused"
              : "scheduled",
      nextCheck: report.schedule?.next ? new Date(report.schedule.next).toISOString() : null,
    };
  },
});

const focus = defineTool({
  ...audience.focus,
  async execute({ body, revision }, ctx) {
    const grant = access(ctx.session);
    if (!grant || grant.digest || ctx.session.parent) throw Error("Access denied");
    return grant.focus.update(body, revision);
  },
});

const schedule = defineTool({
  ...audience.schedule,
  async execute({ action, cron, timezone }, ctx) {
    const grant = access(ctx.session);
    if (!grant || grant.digest) throw Error("Access denied");
    if ((action === "set" || action === "resume") && !grant.notificationChannel)
      throw Error("Configure an authorized notification destination first.");
    const result = await grant.db.changeSchedule(action, cron, timezone);
    return {
      ...result,
      notificationChannel: grant.notificationChannel,
      nextCheck: result.schedule?.next ? new Date(result.schedule.next).toISOString() : null,
    };
  },
});

const manage = defineTool({
  ...audience.manage,
  async execute(input, ctx) {
    const grant = access(ctx.session);
    if (!grant || grant.digest) throw Error("Access denied");
    const { db } = grant;
    if (input.action === "purge") {
      const currentFocus = await grant.focus.read();
      await db.purge(() => grant.focus.update("", currentFocus.revision));
      return { purged: true };
    }
    const cfg = await db.settings();
    const authorized = () => !!access(ctx.session) && !ctx.abortSignal.aborted;
    if (input.action === "set") {
      const profiles = [...new Set(input.profiles!.map((p) => linkedinUrl(p, "watch")))];
      const additions = profiles.filter((p) => !cfg.profiles.includes(p));
      if (!additions.length) {
        const updated = { profiles, schedule: profiles.length ? cfg.schedule : undefined };
        await db.configure(updated);
        return updated;
      }
      if (!grant.enabled) throw Error("Monid is not configured.");
      const source = linkedinSource();
      const { checks, initial, calls, limited } = await screen(
        source,
        additions,
        authorized,
        input.includeFlagged,
      );
      if (!authorized() || JSON.stringify(await db.settings()) !== JSON.stringify(cfg))
        throw Error("Watchlist changed. Read the current settings before editing.");
      if (limited || !initial.size)
        return {
          ...cfg,
          checks,
          calls,
          status: limited
            ? "Rate limited. Watchlist unchanged. Retry later."
            : "Watchlist unchanged",
        };
      // Never silently remove existing profiles on an incomplete replacement.
      const retained =
        initial.size === additions.length ? profiles : [...cfg.profiles, ...initial.keys()];
      if (retained.length > 10)
        return { ...cfg, checks, status: "Watchlist unchanged. Select up to 10 profiles." };
      await db.configure({ profiles: retained, schedule: cfg.schedule });
      const run = await db.refresh(source, authorized, undefined, Date.now(), initial, calls);
      return run
        ? { ...(await db.report({ run: run.id })), checks }
        : { profiles: retained, checks, status: "Watchlist saved. Another check is in progress." };
    } else {
      if (!grant.enabled) throw Error("Monid is not configured.");
      if (input.action === "preview")
        return {
          ...(await db.preview(linkedinSource(), input.post!, authorized)),
          focus: (await grant.focus.read()).body,
        };
      if (!cfg.profiles.length) return { status: "Add a profile before refreshing." };
    }
    const run = await db.refresh(linkedinSource(), authorized);
    return run ? db.report({ run: run.id }) : { status: "A check is already in progress." };
  },
});

export default defineDynamic((ctx) => {
  const grant = access(ctx.session);
  if (!grant) return null;
  const tools: Record<string, DynamicToolSet[string]> = { people };
  if (!grant.digest && !ctx.session.parent) Object.assign(tools, { manage, schedule, focus });
  return tools;
});
