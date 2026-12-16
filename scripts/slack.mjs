// Socket Mode transport for private local testing. Eve owns authentication,
// authorization, deduplication, conversation state, approvals and replies.
import { createHmac } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { installations } from "../apps/backend/src/installation.ts";

const port = process.env.PORT || "3211";
if (!/^\d+$/.test(port)) throw Error("Invalid backend port");
for (const { agent, slack } of installations) {
  const config = slack?.();
  if (!config?.appToken) continue;
  void connect(config).catch(() =>
    console.warn("Check Slack credentials for", agent.definition.id),
  );
}

async function connect({ appToken: app, signingSecret: secret, botToken: bot, team, route }) {
  if (!bot || !secret || !team) throw Error("Incomplete Slack configuration");
  const origin = "http://127.0.0.1:" + port;
  async function api(method, token) {
    const r = await fetch("https://slack.com/api/" + method, {
      method: "POST",
      headers: { authorization: "Bearer " + token },
      signal: AbortSignal.timeout(10000),
    });
    const result = await r.json();
    if (!result.ok) throw Error(method + " failed: " + result.error);
    return result;
  }
  async function forward(socket, msg) {
    if (msg.type === "disconnect") {
      socket.close();
      return;
    }
    if (!msg.envelope_id) return;
    const payload = msg.payload;
    const ack = () => socket.send(JSON.stringify({ envelope_id: msg.envelope_id }));
    if (
      !payload ||
      !["events_api", "interactive"].includes(msg.type) ||
      (payload.team_id ?? payload.team?.id) !== team
    )
      return ack();
    const form = msg.type === "interactive";
    const body = form
      ? new URLSearchParams({ payload: JSON.stringify(payload) }).toString()
      : JSON.stringify(payload);
    const ts = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", secret)
      .update("v0:" + ts + ":" + body)
      .digest("hex");
    const response = await fetch(origin + route, {
      method: "POST",
      body,
      redirect: "error",
      signal: AbortSignal.timeout(2900),
      headers: {
        "content-type": form ? "application/x-www-form-urlencoded" : "application/json",
        "x-slack-request-timestamp": ts,
        "x-slack-signature": "v0=" + signature,
      },
    });
    if (!response.ok) throw Error("Eve returned " + response.status);
    ack();
    console.log("Accepted", payload.event?.type ?? msg.type);
  }
  if ((await api("auth.test", bot)).team_id !== team) throw Error("Workspace mismatch");
  let pause = 1000;
  for (;;) {
    try {
      if (
        !(
          await fetch(origin + "/api/catalog", {
            signal: AbortSignal.timeout(2500),
          })
        ).ok
      )
        throw Error("Backend unavailable");
      const { url } = await api("apps.connections.open", app);
      const socket = new WebSocket(url);
      await new Promise((resolve) => {
        const timer = setTimeout(() => socket.close(), 15000);
        socket.onopen = () => {
          clearTimeout(timer);
          console.log("Slack connected", route);
          pause = 1000;
        };
        socket.onmessage = (event) => {
          void forward(socket, JSON.parse(event.data)).catch(() =>
            console.warn("Slack event not acknowledged. Check Eve."),
          );
        };
        socket.onerror = () => socket.close();
        socket.onclose = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    } catch {
      console.warn("Waiting for Eve or Slack connection");
    }
    await delay(pause);
    pause = Math.min(30000, pause * 2);
  }
}
