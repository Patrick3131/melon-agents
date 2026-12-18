import { defineDynamic } from "eve/tools";
import { noReply } from "eve/tools/no_reply";
import extension from "../extension";

// Webhook turns already get the host's built-in. A candidate-only digest may also be silent.
export default defineDynamic(({ session }) =>
  !session.parent && extension.config.authorize(session)?.digest ? { no_reply: noReply } : null,
);
