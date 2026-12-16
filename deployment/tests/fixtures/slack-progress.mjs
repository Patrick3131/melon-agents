// Model Slack's message identity. Only final replies advance scripted turns.
export function slackProgress() {
  const cards = new Map();
  const updates = [];
  function receive(method, args, ts) {
    const text = args.markdown_text ?? args.text ?? "";
    if (method === "chat.postMessage" && /^[◉✓–]/.test(text)) {
      cards.set(ts, { ...args, ts });
      updates.push(text);
      return;
    }
    const card = cards.get(args.ts);
    if (method !== "chat.update" || !card) return args;
    if (card.channel !== args.channel) throw Error("Cross-channel progress update");
    if (/^[◉✓–]|^Research (finished|stopped)\.$/.test(text)) {
      updates.push(text);
      return;
    }
    cards.delete(args.ts);
    return { ...args, thread_ts: card.thread_ts };
  }
  return { receive, updates, cards };
}
