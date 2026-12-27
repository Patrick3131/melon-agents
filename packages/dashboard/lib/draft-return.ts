type Draft = { href: string; key: string; agent: string };
const pointer = "melon:return-draft";
export const draftChange = "melon:draft-changed";

// Only remember the most recently edited draft. Its owner still manages the text.
export function saveReturnDraft(draft: Draft | null) {
  const value = draft && JSON.stringify(draft);
  if (value === sessionStorage.getItem(pointer)) return;
  if (value) sessionStorage.setItem(pointer, value);
  else sessionStorage.removeItem(pointer);
  window.dispatchEvent(new Event(draftChange));
}

export function returnDraft(): Draft | undefined {
  try {
    const draft: Draft | null = JSON.parse(sessionStorage.getItem(pointer) ?? "null");
    if (draft && /^(?:\/(chat|collections|s)\/[^/\\]+|\/workspace\?)/.test(draft.href) &&
      sessionStorage.getItem(draft.key)?.trim()) return draft;
  } catch { /* An older browser session might hold a different draft format. */ }
}
