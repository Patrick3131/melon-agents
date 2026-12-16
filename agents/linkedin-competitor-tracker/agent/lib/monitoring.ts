import { nextOccurrence, type Schedule, type Once } from "@melon/agent-runtime/schedules";

export type Readiness = {
  enabled: boolean;
  notificationChannel?: string;
};

// A blocked delivery does not erase the user's saved cadence.
export function monitoring(
  { profiles, schedule, once, lastCheck }: { profiles: string[]; once?: Once; schedule: Schedule | null; lastCheck: string | null },
  { enabled, notificationChannel }: Readiness,
) {
  const status = !schedule ? "off" : schedule.next === null ? "paused" : "active";
  const next = nextOccurrence({ schedule: schedule ?? undefined, once });
  const issue = !profiles.length ? null : !enabled ? "Monid API key missing."
    : next !== undefined && !notificationChannel ? "Finish setting up Slack delivery to run scheduled checks."
    : null;
  return {
    status,
    label: !profiles.length ? "No profiles yet" : issue ? "Automatic checks blocked"
      : once ? "One-time check scheduled · recurring checks " + status : "Automatic checks " + status,
    issue,
    lastCheck,
    nextCheck: profiles.length && !issue && next != null ? new Date(next).toISOString() : null,
    once: once ? { at: once.at, timezone: once.timezone, next: once.next } : null,
    schedule: schedule && { cron: schedule.cron, timezone: schedule.timezone },
    notificationChannel: notificationChannel ?? null,
  };
}

// Only expose timing through the current monitoring summary, even for historical reports.
export function withoutTiming<T extends object>(result: T) {
  const copy = { ...result };
  if ("once" in copy) delete copy.once;
  if ("schedule" in copy) delete copy.schedule;
  return copy;
}
