// Eve records the authenticated sender on each admitted delivery, including follow-ups.
type Principal = { id: string; type: string };
export const operatorPrefix = "Dashboard operator: ";
export const operatorId = "local-operator";

export function isOperator(sender?: Principal) {
  return sender?.type === "service" && sender.id === operatorId;
}

export function participantText(parse: (text: string) => string | undefined, text: string, sender?: Principal) {
  if (isOperator(sender)) return text.startsWith(operatorPrefix) ? text.slice(operatorPrefix.length) : text;
  return parse(text);
}
