import { slackUserAllowed } from "./conversations";
import { toolLabel } from "../sessions/inspection";
import {
  defaultSlackAuth,
  defineSlackRenderer,
  loadThreadContextMessages,
  type SlackInboundMessageContext,
  type SlackEventContext,
  type SlackRenderHandler,
  slackChannel,
  type SlackMessage,
} from "eve/channels/slack";
import { call, calls } from "eve/events";
import type { Installation } from "../host";

type SlackConfig = NonNullable<Installation["slack"]>;

// Eve posts task cards and replies separately. Keep one message per delegated
// turn using the renderer’s bound thread, Slack handle and persisted state.
type Progress = { turn: string; ts: string; text: string };
function progressState(channel: SlackEventContext): SlackEventContext["state"] & { progress?: Progress } {
  return channel.state;
}

async function replaceProgress(channel: SlackEventContext, turn: string, text: string) {
  const state = progressState(channel);
  const card = state.progress;
  if (!card || card.turn !== turn || text.length > 12000) return false;
  try {
    const result = await channel.slack.request("chat.update", {
      channel: state.channelId,
      ts: card.ts,
      markdown_text: text,
    });
    if (!result.ok) return false;
    card.text = text;
    return true;
  } catch {
    return false;
  }
}

export function agentSlack(config: SlackConfig, mount: string, labels: Record<string, string> = {},
  onOwnerThread?: (session: string, address: string) => Promise<void>) {
  const { botToken, signingSecret, route, simulator, threadHistory } = config();
  function policy(team?: string | null, channel?: string | null) {
    const current = config();
    if (!team || !channel || current.team !== team) return;
    if (
      (current.dms === "only" || !/^[CG][A-Z0-9]+$/.test(channel)) &&
      !(current.dms !== false && /^D[A-Z0-9]+$/.test(channel))
    )
      return;
    if ((current.users === "channel" || (current.restrictChannels && !channel.startsWith("D"))) &&
        !current.channels?.includes(channel)) return;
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
      !slackUserAllowed(route, user) ||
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
      (route.workspaceMembers && (message.raw.bot_id ||
        (message.raw.user_team && message.raw.user_team !== route.team))) ||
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
      const context = history
        .filter(
          (m) =>
            !m.isMe &&
            !m.botId &&
            m.user &&
            slackUserAllowed(route, m.user) &&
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

  // Display only registered activity names, never model arguments or reasoning.
  async function progress(
    event: { data: { callId: string } },
    ctx: Parameters<SlackRenderHandler<"call.started">>[1],
    next: () => Promise<void>,
  ) {
    const current = call(ctx.view, event.data.callId);
    if (!current || current.hidden || (current.kind !== "agent" && !toolLabel(current.name, mount, labels))) return next();
    const { channel, session } = ctx;
    const state = progressState(channel);
    const auth = session.auth.current;
    const turn = session.turn.id;
    const route = policy(state.teamId ?? String(auth?.attributes.team_id), state.channelId);
    if (
      session.schedule || current.turnId !== turn || !state.threadTs || !route ||
      auth?.authenticator !== "slack-webhook" || auth.attributes.melonMount !== mount ||
      !state.triggeringUserId ||
      !slackUserAllowed(route, state.triggeringUserId)
    ) return;
    const tasks = calls(ctx.view, { turnId: turn }).filter(t =>
      !t.hidden && (t.kind === "agent" || toolLabel(t.name, mount, labels)));
    const running = tasks.some(t => !t.endedAt);
    const lines = tasks.slice(-6).map(t => {
      const label = toolLabel(t.name, mount, labels) ?? "Working";
      if (!t.endedAt) return "◉ " + label;
      if (t.state === "completed") return "✓ " + label;
      return "– " + label + (t.state === "cancelled" ? " stopped" : " incomplete");
    });
    if (!running) lines.push("◉ Preparing the reply");
    const text = lines.join("\n");
    if (state.progress?.turn === turn) {
      if (state.progress.text !== text) await replaceProgress(channel, turn, text);
    } else if (running) {
      try {
        const { id } = await channel.thread.post({ markdown: text });
        if (id) state.progress = { turn, ts: id, text };
      } catch {
        // Progress is optional. Eve can still deliver the final answer.
      }
    }
  }

  const renderer = defineSlackRenderer({
    taskCard: () => null,
    events: {
      "call.started": progress,
      "call.settled": progress,
      async "call.requested"(event, _, next) {
        if (event.data.capability.kind !== "agent") return next();
      },
      async "content.delta"() {},
      async "turn.settled"(event, ctx, next) {
        const state = progressState(ctx.channel);
        if (state.progress?.turn === ctx.session.turn.id) {
          await replaceProgress(ctx.channel, ctx.session.turn.id,
            event.data.outcome === "completed" ? "Research finished." : "Research stopped.");
          delete state.progress;
        }
        await next();
        const auth = ctx.session.auth.current;
        const { team, users } = config();
        if (onOwnerThread && ctx.session.schedule && auth?.attributes.ownerSchedule === "true" &&
            auth.attributes.melonMount === mount && team && auth.attributes.team_id === team &&
            users !== "channel" && users.length === 1 && auth.attributes.user_id === users[0] &&
            state.channelId === auth.attributes.channel_id && /^D[A-Z0-9]+$/.test(state.channelId ?? "") &&
            state.threadTs && /^\d{10}\.\d{1,9}$/.test(state.threadTs)) {
          try {
            await onOwnerThread(ctx.session.id, [team, state.channelId, state.threadTs, users[0]].join("/"));
          } catch {
            console.warn("Could not index scheduled Slack thread", mount);
          }
        }
      },
      async "content.completed"(event, ctx, next) {
        const state = progressState(ctx.channel);
        if (event.data.kind === "reasoning") return;
        const auth = ctx.session.auth.current;
        const team = state.teamId ?? auth?.attributes.team_id;
        const route = policy(String(team), state.channelId);
        if (!route || !auth) return;
        // A dashboard follow-up or resume is authorized against its original Slack address.
        if (
          auth.authenticator === "workbench-operator" && auth.attributes.melonMount === mount &&
          !ctx.session.schedule &&
          auth.principalId === "local-operator" &&
          typeof auth.attributes.address === "string" &&
          (state.triggeringUserId ? slackUserAllowed(route, state.triggeringUserId) :
            state.channelId?.startsWith("D") && route.users !== "channel" && route.users.length === 1 &&
            route.users[0] === auth.attributes.address.split("/")[3]) &&
          auth.attributes.address.startsWith([team, state.channelId, state.threadTs, ""].join("/")) &&
          slackUserAllowed(route, auth.attributes.address.split("/")[3])
        )
          return next();
        if (auth.authenticator === "scheduled-wake" && auth.principalId === "scheduled-wake/" + mount &&
            auth.attributes.ownerSchedule === "true" && auth.attributes.melonMount === mount &&
            route.users !== "channel" && route.users.length === 1 && route.users[0] === auth.attributes.user_id &&
            state.threadTs && state.channelId?.startsWith("D") && auth.attributes.channel_id === state.channelId &&
            auth.attributes.address === [team, state.channelId, state.threadTs, route.users[0]].join("/"))
          return next();
        if (
          auth.authenticator === "slack-webhook" &&
          state.triggeringUserId &&
          slackUserAllowed(route, state.triggeringUserId) &&
          auth.attributes.melonMount === mount
        ) {
          const { data } = event;
          if (
            data.kind === "text" && data.phase === "reply" &&
            typeof data.value === "string" && data.value &&
            await replaceProgress(ctx.channel, ctx.session.turn.id, data.value)
          ) {
            delete state.progress;
            return;
          }
          return next();
        }
        if (
          route.dms !== false && /^D[A-Z0-9]+$/.test(state.channelId ?? "") && ctx.session.schedule &&
          auth.attributes.ownerSchedule === "true" && auth.attributes.melonMount === mount &&
          route.users !== "channel" && route.users.length === 1 && route.users[0] === auth.attributes.user_id &&
          auth.attributes.channel_id === state.channelId && auth.attributes.team_id === team
        ) return next();
        if (
          route.digest &&
          (auth.authenticator === mount + "-digest" ||
            (ctx.session.schedule && auth.attributes.scheduledReport === "true" && auth.attributes.melonMount === mount)) &&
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
    renderers: [renderer],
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
