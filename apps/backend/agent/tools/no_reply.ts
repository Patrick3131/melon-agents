import { defineDynamic } from "eve/tools";
import { noReply } from "eve/tools/no_reply";

// Only Slack conversations may end a turn silently.
export default defineDynamic(({ session }) =>
  !session.parent && session.auth.current?.authenticator === "slack-webhook"
    ? { no_reply: noReply }
    : null,
);
