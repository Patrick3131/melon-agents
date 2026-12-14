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
  return process.env.MELON_WORKBENCH;
}
