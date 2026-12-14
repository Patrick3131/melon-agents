import {
  defaultSlackAuth,
  defineSlackRenderer,
  loadThreadContextMessages,
  type SlackInboundMessageContext,
  slackChannel,
  type SlackMessage,
} from "eve/channels/slack";
import { partnershipConfig } from "./config";

function permitted(
  teamId?: string | null,
  channelId?: string | null,
  actor?: string | null,
) {
  const { team, users, channels } = partnershipConfig();
  return (
    !!team &&
    teamId === team &&
    !!actor &&
    users.includes(actor) &&
    !!channelId &&
    (channelId.startsWith("D") || channels.includes(channelId))
  );
}

function allowed(message: SlackMessage) {
  return (
    permitted(message.teamId, message.channelId, message.author?.userId) &&
    (!message.installationTeamId ||
      message.installationTeamId === message.teamId) &&
    !message.author?.isBot &&
    !message.raw.is_ext_shared_channel
  );
}

// Use Eve's thread window explicitly so excluded users never reach model history.
async function admit(ctx: SlackInboundMessageContext, message: SlackMessage) {
  if (!allowed(message)) return null;
  const auth = defaultSlackAuth(message, ctx);
  const unavailable = {
    auth,
    context: [
      "Earlier Slack replies could not be loaded. Explain the gap if relevant and ask for any missing text before quoting it.",
    ],
  };
  try {
    const history = await loadThreadContextMessages(ctx.thread, message, {
      since: "last-agent-reply",
    });
    // SlackThread.refresh may report missing_scope in logs and resolve with
    // an empty window. A reply always has a root when history is available.
    if (message.ts !== message.threadTs && !ctx.thread.recentMessages.length)
      return unavailable;
    const { users } = partnershipConfig();
    const context = history
      .filter(
        (m) =>
          !m.isMe &&
          !m.botId &&
          m.user &&
          users.includes(m.user) &&
          m.threadTs === message.threadTs &&
          m.text.trim(),
      )
      .slice(-20)
      .map(
        (m) =>
          "Prior Slack message (quoted context) " +
          JSON.stringify({
            user: m.user,
            ts: m.ts,
            text: m.text.slice(0, 4000),
          }),
      );
    return { auth, context };
  } catch {
    return unavailable;
  }
}

// Keep native task progress and replies. Slack's default renderer also
// publishes reasoning snippets in the shared thread status. Only the first
// delta has a kind, so suppress all raw deltas before rendering.
const privateStatus = defineSlackRenderer({
  events: {
    async "content.delta"() {},
    async "content.completed"(event, ctx, next) {
      const state = ctx.channel.state;
      if (
        event.data.kind !== "reasoning" &&
        permitted(state.teamId, state.channelId, state.triggeringUserId)
      )
        return next();
    },
  },
});

export default slackChannel({
  renderers: [privateStatus],
  api: { apiBaseUrl: partnershipConfig().simulator },
  onAppMention: admit,
  onDirectMessage: admit,
  onAnswers: (ctx, s) =>
    ctx.slack.channelId.startsWith("D") &&
    ctx.defaultAuth.principalId ===
      "slack:" + partnershipConfig().team + ":" + s.user.id &&
    partnershipConfig().users.includes(s.user.id) &&
    partnershipConfig().editors.includes(s.user.id)
      ? { auth: ctx.defaultAuth }
      : null,
});
