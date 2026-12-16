import { defineDynamic, defineTool } from "eve/tools";
import { linkedinSource, linkedinUrl } from "@melon/tool-providers/linkedin";
import { screen } from "../lib/screen";
import { monitoring, withoutTiming } from "../lib/monitoring";
import { coordinatorAccess } from "../lib/access";
import { audience } from "../lib/capabilities";

const manage = defineTool({
  ...audience.manage,
  async execute(input, ctx) {
    const grant = coordinatorAccess(ctx.session);
    if (!grant) throw Error("Access denied");
    const { db, enabled: ready, focus } = grant;
    async function apply() {
      if (input.action === "purge") {
        const currentFocus = await focus.read();
        await db.purge(() => focus.update("", currentFocus.revision));
        return { purged: true };
      }
      const cfg = await db.settings();
      const authorized = () => !!coordinatorAccess(ctx.session) && !ctx.abortSignal.aborted;
      if (input.action === "set") {
        const profiles = [...new Set(input.profiles!.map((p) => linkedinUrl(p, "watch")))];
        const additions = profiles.filter((p) => !cfg.profiles.includes(p));
        if (!additions.length) {
          const updated = profiles.length ? { ...cfg, profiles } : { profiles };
          await db.configure(updated);
          return updated;
        }
        if (!ready) throw Error("Monid is not configured.");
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
        await db.configure({ ...cfg, profiles: retained });
        const run = await db.refresh(source, authorized, undefined, Date.now(), initial, calls);
        return run
          ? { ...(await db.report({ run: run.id })), checks }
          : { profiles: retained, checks, status: "Watchlist saved. Another check is in progress." };
      } else {
        if (!ready) throw Error("Monid is not configured.");
        if (input.action === "preview")
          return {
            ...(await db.preview(linkedinSource(), input.post!, authorized)),
            focus: (await focus.read()).body,
          };
        if (!cfg.profiles.length) return { status: "Add a profile before refreshing." };
      }
      const run = await db.refresh(linkedinSource(), authorized);
      return run ? db.report({ run: run.id }) : { status: "A check is already in progress." };
    }
    const result = await apply();
    if (input.action === "preview") return result;
    const snapshot = await db.status();
    return { ...withoutTiming(result), profiles: snapshot.profiles, monitoring: monitoring(snapshot, grant) };
  },
});

export default defineDynamic(({ session }) => coordinatorAccess(session) ? manage : null);
