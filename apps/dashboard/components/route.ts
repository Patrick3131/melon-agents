const destinations = new Set(["activity", "workspace", "schedules", "agents", "runs", "chat", "collections", "s"]);

export function validRoute(view: string[]) {
  if (!view.length) return true;
  if (!destinations.has(view[0]) || view.length > 2) return false;
  return view.length === 2 ? !["activity", "workspace", "schedules"].includes(view[0]) : !["collections", "s"].includes(view[0]);
}
