import { resolve } from "node:path";

// Keep state outside the generated host and register the TS loader in Eve's child processes.
export const env = {
  ...process.env,
  WORKFLOW_LOCAL_DATA_DIR: resolve(process.env.WORKFLOW_LOCAL_DATA_DIR || ".eve/.workflow-data"),
  NODE_OPTIONS: [process.env.NODE_OPTIONS, "--import=tsx"].filter(Boolean).join(" "),
};
export const port = Number(process.env.PORT ?? 3211);
export const ui = Number(process.env.DASHBOARD_PORT ?? 3210);
