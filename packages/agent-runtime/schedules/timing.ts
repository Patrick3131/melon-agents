import type { ScheduleRequest } from "../tools/schedule";
import { CronDate, CronExpressionParser } from "cron-parser";

export type Schedule = { cron: string; timezone: string; next: number | null };

export function recurring(cron: string, timezone: string, now = Date.now()): Schedule {
  if (cron.trim().split(/\s+/).length !== 5) throw Error("Use five cron fields.");
  new Intl.DateTimeFormat("en", { timeZone: timezone });
  const next = CronExpressionParser.parse(cron, {
    tz: timezone,
    currentDate: new Date(now),
    strict: false,
  })
    .next()
    .getTime();
  return { cron, timezone, next };
}

export type Once = { next: number; timezone: string; at: string };
export type Timing = { schedule?: Schedule; once?: Once };

export function oneTime(
  timing: { type: "single"; at: string } | { type: "delay"; minutes: number },
  timezone: string,
  now = Date.now(),
): Once {
  const value = timing.type === "delay" ? Math.ceil(now / 60000 + timing.minutes) * 60000 : timing.at;
  const date = new CronDate(value, timezone);
  const two = (n: number) => String(n).padStart(2, "0");
  const at =
    date.getFullYear() +
    "-" +
    two(date.getMonth() + 1) +
    "-" +
    two(date.getDate()) +
    "T" +
    two(date.getHours()) +
    ":" +
    two(date.getMinutes());
  if (timing.type === "single" && timing.at !== at) throw Error("That local time does not exist.");
  if (!(date.getTime() > now)) throw Error("Choose a future time.");
  return { next: date.getTime(), timezone, at };
}

export function nextOccurrence({ schedule, once }: Timing) {
  const repeating = schedule?.next;
  return repeating == null ? once?.next : Math.min(repeating, once?.next ?? Infinity);
}

// A single run satisfies both requests if their timestamps coincide.
export function afterOccurrence<T extends Timing>(settings: T, due: number) {
  const updated = { ...settings };
  if (updated.once?.next === due) delete updated.once;
  if (updated.schedule?.next === due)
    updated.schedule = recurring(updated.schedule.cron, updated.schedule.timezone);
  return updated;
}

// A predefined operation owns one recurring cadence and one independent reminder.
export function editTiming<T extends Timing>(
  current: T,
  { action, name, expression, task }: Omit<ScheduleRequest, "target">,
  defaultZone: string,
): T {
  const updated = { ...current };
  if (task) throw Error("A predefined operation does not accept task instructions.");
  if (action === "list") return updated;
  if (action === "create" || action === "update") {
    if (!expression) throw Error("Supply timing.");
    const key = expression.type === "cron" ? "recurring" : "once";
    if (name && name !== key) throw Error("Use " + key + " for this timing.");
    const previous = key === "once" ? current.once : current.schedule;
    if (previous && action === "create") throw Error(key + " already exists. Use update to move it.");
    if (!previous && action === "update") throw Error(key + " does not exist. Use create.");
    const zone =
      (expression.type !== "delay" && expression.timezone) ||
      previous?.timezone ||
      current.schedule?.timezone ||
      defaultZone;
    if (expression.type === "cron") {
      updated.schedule = recurring(expression.cron, zone);
      if (current.schedule?.next === null) updated.schedule.next = null;
    } else updated.once = oneTime(expression, zone);
  } else if (name === "once") {
    if (action !== "remove") throw Error("Only recurring timing can pause or resume.");
    delete updated.once;
  } else {
    if (name !== "recurring") throw Error("Choose once or recurring.");
    if (action === "remove") delete updated.schedule;
    else if (!current.schedule) throw Error("No recurring schedule.");
    else if (action === "pause") updated.schedule = { ...current.schedule, next: null };
    else if (current.schedule.next === null)
      updated.schedule = recurring(current.schedule.cron, current.schedule.timezone);
  }
  return updated;
}

export const occurrenceId = (due: number) => "scheduled-" + due;

// Reuse a committed result on delivery retries. The operation retains its own
// collection lock and must compare the original timing when advancing.
export async function runDue<S extends Timing, R>(job: {
  settings: () => Promise<S>;
  authorized: () => boolean;
  saved: (id: string) => Promise<R | undefined>;
  collect: (due: number) => Promise<R | undefined>;
  deliver: (result: R, once: boolean, settings: S) => Promise<void>;
  advance: (settings: S) => Promise<void>;
}) {
  const settings = await job.settings();
  const due = nextOccurrence(settings);
  if (due == null || due > Date.now() || !job.authorized()) return;
  const result = (await job.saved(occurrenceId(due))) ?? (await job.collect(due));
  if (!result || !job.authorized() || nextOccurrence(await job.settings()) !== due) return;
  await job.deliver(result, settings.once?.next === due, settings);
  await job.advance(settings);
}
