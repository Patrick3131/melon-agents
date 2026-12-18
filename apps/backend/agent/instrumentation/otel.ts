import { otel } from "eve/instrumentation/otel";
import { workbenchMode } from "../../src/config";

// Dynamic subagents cannot declare experimental.workflow. Eve derives their
// retention from the parent trace decision. Single-owner workbenches use no external exporter.
export default otel({
  tracePolicy: () => workbenchMode() === "local"
    ? { emit: true, recordInputs: true, recordOutputs: true }
    : true,
});
