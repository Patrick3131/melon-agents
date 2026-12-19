import "server-only";

export const privateWorkbench = () => process.env.MELON_WORKBENCH === "private";

export function compactChatConfig() {
  const parent = process.env.MELON_CHAT_PARENT;
  const agent = process.env.MELON_CHAT_AGENT;
  const operator = process.env.MELON_CHAT_OPERATOR;
  if (
    !parent ||
    !agent ||
    !operator ||
    !/^https:\/\/[a-z0-9.-]+$/.test(parent) ||
    !/^[a-z0-9-]+$/.test(agent)
  )
    return;
  return { parent, agent, operator };
}
