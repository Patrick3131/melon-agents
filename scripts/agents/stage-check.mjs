import { stageApp } from "../../apps/backend/scripts/stage.ts";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export default function stage({ root, app, entry, id, factory }) {
  stageApp(join(root, "apps/backend"), app, [entry]);
  // The host imports this module too. Retain the original query adapter but bind
  // only the selected installation. Do not copy the deployment registry.
  writeFileSync(
    join(app, "src/registry.mjs"),
    `import * as host from "../../../agents/${id}/host/index.ts";\nexport const install = (query) => [${factory ? "host.install(query)" : "host.installation"}];\n`,
  );
}
