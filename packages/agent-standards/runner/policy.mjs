import { existsSync, readFileSync } from "node:fs";
import defaults from "./defaults.json" with { type: "json" };

// Always resolve overrides from the caller, including for a packed installation.
const file = "checks.config.json";
const local = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
export default {
  ...defaults,
  ...local,
  ci: { ...defaults.ci, ...local.ci },
  boundaries: { ...defaults.boundaries, ...local.boundaries },
  routes: [...defaults.routes, ...(local.routes ?? [])],
};
