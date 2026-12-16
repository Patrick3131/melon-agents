export const dateRanges = [
  ["today", "Today"],
  ["week", "Last 7 days"],
  ["month", "Last 30 days"],
  ["before", "Before today"],
  ["older", "Over 30 days ago"],
] as const;

export function dateWindow(range: string, now = new Date()) {
  const day = (offset: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset).getTime();
  if (range === "before") return [-Infinity, day(0)];
  if (range === "older") return [-Infinity, day(-29)];
  return [day(range === "month" ? -29 : range === "week" ? -6 : 0), day(1)];
}
