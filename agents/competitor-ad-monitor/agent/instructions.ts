import { defineDynamic, defineInstructions } from "eve/instructions";
import extension from "./extension";
import { instructions, digest, evidence } from "./lib/prompt";
export default defineDynamic(({ session }) => {
  const grant = extension.config.authorize(session);
  return grant
    ? defineInstructions({ content: (grant.digest ? digest : instructions) + "\n\n" + evidence })
    : null;
});
