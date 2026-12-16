import {
  defaultSlackAuth,
  defineSlackRenderer,
  loadThreadContextMessages,
  type SlackInboundMessageContext,
  slackChannel,
  type SlackMessage,
} from "eve/channels/slack";
import type { Installation } from "./host";

type SlackConfig = NonNullable<Installation["slack"]>;

export function agentSlack(config: SlackConfig, mount: string) {
  const { botToken, signingSecret, route, simulator, threadHistory } = config();
  function policy(team?: string | null, channel?: string | null) {
    const current = config();
    if (!team || !channel || current.team !== team) return;
    if (
      !/^[CG][A-Z0-9]+$/.test(channel) &&
      !(current.dms !== false && /^D[A-Z0-9]+$/.test(channel))
    )
      return;
    if (current.users === "channel" && !current.channels?.includes(channel)) return;
    return current;
  }

  function admitted(
    auth: ReturnType<typeof defaultSlackAuth> | null,
    channel: string,
    user?: string | null,
    route = policy(String(auth?.attributes.team_id ?? ""), channel),
  ) {
    if (!auth || !user) return null;
    const team = String(auth.attributes.team_id ?? "");
    if (
      !route ||
      route.team !== team ||
      (route.users !== "channel" && !route.users.includes(user)) ||
      auth.principalId !== "slack:" + team + ":" + user
    )
      return null;
    // Every installation has an explicit identity, regardless of optional features.
    return { ...auth, attributes: { ...auth.attributes, melonMount: mount } };
  }

  // Use Eve's thread window explicitly so excluded users never reach model history.
  async function admit(ctx: SlackInboundMessageContext, message: SlackMessage, followup = false) {
    const route = policy(message.teamId, message.channelId);
    if (
      !route ||
      (message.installationTeamId && message.installationTeamId !== message.teamId) ||
      message.author?.isBot ||
      message.raw.is_ext_shared_channel
    )
      return null;
    const auth = admitted(
      defaultSlackAuth(message, ctx),
      message.channelId,
      message.author?.userId,
      route,
    );
    if (!auth || (followup && !(await ctx.isSubscribed()))) return null;
    if (!route.threadHistory) return { auth, context: [] };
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
      if (message.ts !== message.threadTs && !ctx.thread.recentMessages.length) return unavailable;
      const { users } = route;
      const context = history
        .filter(
          (m) =>
            !m.isMe &&
            !m.botId &&
            m.user &&
            (users === "channel" || users.includes(m.user)) &&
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

  // Default task titles quote delegation inputs. Keep those and reasoning
  // out of shared threads while retaining Eve's replies and interaction cards.
  const privateStatus = defineSlackRenderer({
    taskCard: () => null,
    events: {
      async "content.delta"() {},
      async "content.completed"(event, ctx, next) {
        const state = ctx.channel.state;
        if (event.data.kind === "reasoning") return;
        const auth = ctx.session.auth.current;
        const team = state.teamId ?? auth?.attributes.team_id;
        const route = policy(String(team), state.channelId);
        if (!route || !auth) return;
        // A dashboard resume is authorized against its original Slack address.
        if (
          auth.authenticator === "workbench-resume" &&
          !route.digest &&
          auth.principalId === "local-operator" &&
          state.triggeringUserId &&
          (route.users === "channel" || route.users.includes(state.triggeringUserId)) &&
          auth.attributes.address ===
            [team, state.channelId, state.threadTs, state.triggeringUserId].join("/")
        )
          return next();
        if (
          auth.authenticator === "slack-webhook" &&
          state.triggeringUserId &&
          (route.users === "channel" || route.users.includes(state.triggeringUserId)) &&
          auth.attributes.melonMount === mount
        )
          return next();
        if (
          route.digest &&
          auth.authenticator === mount + "-digest" &&
          auth.attributes.channel_id === state.channelId &&
          auth.attributes.team_id === team
        )
          return next();
      },
    },
  });

  return slackChannel({
    // Eve searches earlier replies for attachments unless uploads are disabled.
    uploadPolicy: threadHistory ? undefined : "disabled",
    renderers: [privateStatus],
    route,
    // Eve otherwise falls back to process-wide credentials for an unconfigured app.
    credentials:
      botToken && signingSecret
        ? { botToken, signingSecret }
        : {
            webhookVerifier: () => {
              throw Error("Slack app not configured");
            },
            botToken: () => {
              throw Error("Slack app not configured");
            },
          },
    api: { apiBaseUrl: simulator },
    onAppMention: (ctx, message) => admit(ctx, message),
    onDirectMessage: (ctx, message) => admit(ctx, message),
    async onMessage(ctx, message) {
      // Eve owns the subscription and routes explicit mentions and DMs above.
      if (
        message.author?.isBot !== false ||
        message.raw.bot_id ||
        !message.threadTs ||
        message.ts === message.threadTs ||
        ctx.isBotMentioned()
      )
        return null;
      // Only unambiguous courtesy replies. Keep approvals, questions and uploads.
      if (
        !message.attachments?.length &&
        !message.raw.files &&
        /^(?:thanks|thank you|danke|🙏|:pray:)[.!]*$/iu.test(message.text.trim())
      )
        return null;
      const decision = await admit(ctx, message, true);
      if (!decision) return null;
      return {
        ...decision,
        status: "deferred",
        guidance:
          "This is an unmentioned reply in your Slack thread. Continue if the person is asking you a question or following up on your work. For side conversations, messages addressed to someone else or simple acknowledgments, call no_reply immediately without taking any other action.",
      };
    },
    onAnswers(ctx, submission) {
      const auth = admitted(ctx.defaultAuth, ctx.slack.channelId, submission.user.id);
      return auth ? { auth } : null;
    },
    onStop(ctx, event) {
      const auth = admitted(ctx.defaultAuth, event.channelId, event.userId);
      return auth ? { auth } : null;
    },
  });
}
