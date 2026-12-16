export function chatTitle(text: string) {
  return text.replace(/\[([^\]]+)\]\([^)]*(?:\)|$)/g, "$1")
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
