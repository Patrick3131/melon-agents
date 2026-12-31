import { interpreters } from "../tools/sandbox/capabilities";
import { mountDocuments } from "./document-mount";
import { defineSandbox } from "eve/sandbox";
import { JustBashSandbox } from "eve/sandbox/just-bash";

// Eve prepares a session workspace even with defaultTools disabled.
// Keep preparation independent of the build host's Docker daemon.
export const environment = JustBashSandbox.environment({
  autoInstall: false,
  ...interpreters,
  experimental: { filesystem: mountDocuments },
});
export default defineSandbox(() => environment.open());
