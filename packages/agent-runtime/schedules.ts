import { CronExpressionParser } from "cron-parser";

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
