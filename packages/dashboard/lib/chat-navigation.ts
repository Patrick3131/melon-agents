export function chatTitle(text: string) {
  return text.replace(/\s+Record ID: [a-f0-9-]{36}(?:\s+Section: [a-z-]+)?$/i, "").replace(/\[([^\]]+)\]\([^)]*(?:\)|$)/g, "$1")
    .replace(/<https?:\/\/[^|>]+\|([^>]+)>/g, "$1")
    .replace(/\*\*|__|`/g, "").replace(/@@+/g, "@").replace(/\s+/g, " ").trim();
}

export function recentTime(date: string, now: number) {
  const age = Math.max(0, now - Date.parse(date));
  if (age < 60000) return "now";
  if (age < 3600000) return Math.floor(age / 60000) + "m";
  if (age < 86400000) return Math.floor(age / 3600000) + "h";
  return new Date(date).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

// Only restore local conversation and agent routes. Never follow arbitrary storage values.
export function chatPath(path: string | null, agents: string[]) {
  if (!path) return;
  const [route, hash] = path.split("#");
  if (hash && !/^[\w%/-]+$/.test(hash)) return;
  if (agents.some(id => route === "/chat/" + id) || /^\/s\/[a-f0-9-]{36}$/.test(route))
    return path;
}

// Record links may select an opaque UUID, never supply message text or send a turn.
export function recordFromHash(hash: string) {
  return /^#conversation\/record\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i.exec(hash)?.[1];
}

// The parent can identify a record but cannot provide message content or choose a session.
export function launchContext(value: unknown) {
  if (!value || typeof value !== "object" || !("record" in value) ||
      typeof value.record !== "string") return;
  const id = recordFromHash("#conversation/record/" + value.record);
  if (!id) return;
  const label = "label" in value && typeof value.label === "string" ? value.label.slice(0, 100) : "";
  const section = "section" in value && typeof value.section === "string" && /^[a-z-]{1,32}$/.test(value.section) ? value.section : undefined;
  return { id, label: label || "Record …" + id.slice(-8), section };
}
