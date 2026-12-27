export const storage = {
  postgres: process.env.MELON_WORLD === "postgres",
  directory: process.env.WORKFLOW_LOCAL_DATA_DIR || ".eve/.workflow-data",
  url: process.env.WORKFLOW_POSTGRES_URL,
};

export function localEve() {
  return {
    key: process.env.MELON_INTERNAL_KEY,
    origin: "http://127.0.0.1:" + (process.env.PORT || "3211"),
  };
}

// Local development binds the backend to loopback. Compose uses a private
// backend and exposes dashboard run files only. Other deployments opt in.
export function workbenchMode() {
  // Authenticated single-owner deployments use the existing operator grants.
  return ownerDeployment() ? "local" : process.env.MELON_WORKBENCH;
}

export function ownerDeployment() {
  return process.env.MELON_WORKBENCH === "owner";
}

export function dashboardKey() {
  return process.env.MELON_DASHBOARD_KEY;
}

// MCP often arrives through a private tunnel whose origin cannot serve the UI.
export function dashboardOrigin() {
  const value = process.env.MELON_DASHBOARD_ORIGIN;
  if (!value || workbenchMode() !== "local" || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.origin !== value) return;
  if (url.protocol === "https:" || (!ownerDeployment() && url.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))) return url.origin;
}
