# Melon dashboard design system

Dashboard hosts share [components](packages/dashboard/components), [theme tokens](packages/dashboard/styles.css) and [chat styles](packages/dashboard/chat.css). Define each reusable style once in the package. Hosts supply content, permissions and actions.

## Foundations

| Element | Rule |
| --- | --- |
| Surfaces | Use `--bg` for the page, `--card` for panels and `--soft` for inset content. Separate groups with spacing or a thin `--border`. |
| Text | Use `--ink` for content and primary actions, `--muted` for metadata. Use locally served Inter with Geist and system fallbacks. Reserve monospace for code and IDs. |
| Type | Set labels at 12–13px, interface text at 14px, answers at 15px with 1.7 line height and conversation titles at 18px. |
| Color | Use `--accent` for links and selection, `--tint` for selected backgrounds and `--ring` for focus. Pair `--warning` and `--danger` with explicit text. |
| Shape | Use 8px gaps within controls and 16–24px between groups. Round controls by 6px, panels by 10px and the composer by 15px. Reserve shadows for raised surfaces. |

## Patterns

- **Chat** — Align answers and the docked composer in a centered 46rem column. Right-align user bubbles. Lead with the answer, cite sources inline and collapse tool activity. Enter sends. Shift + Enter adds a line.
- **Navigation** — Lead with the subject. Group turns by conversation and link each to its message. Keep standalone reports wide. Preserve drafts and reading position.
- **Files** — Show the audience before editing. Preview Markdown beside chat or full-screen on phones. Preserve both drafts on conflict.
- **Feedback** — Show progress and Stop during work. On failure, retain verified results and offer a next step. Keep private details out of errors.

## Shared work across agents

One responsive sidebar serves chats, run details, collections, profiles and schedules. Use the same destinations in the phone drawer. Keep Activity and Teams visible under Find. Use the yellow header in both themes. Group explicit pins by kind. Use the same sidebar for the selected team's member tree, file tree, sheets or chats. Derive search results locally from the permitted directory. Fetch full details only for the selected item.

- **Connected services** — Prefer MCP discovery for internal service actions. In agent details, show the service, connected workspace and available actions for the current caller. In Activity, identify the service and operation once. Distinguish an unavailable connection from an empty result. Never expose credentials or private scopes.
- **Teams** — Show independent members with their specialists. Use Members, Files, Tables and Chats in one workspace. On phones the active tab opens the list. Open files in the tree and tables in a sortable grid. Keep related sheets one click away. Generate read-only `TEAM.md` from authorized profiles on demand.
- **Resources** — Show the audience by name. Combine registrations only when their owners mark them shared, load them on demand and open a linked item without search controls. Keep tool and skill counts on Agent and connection setup one level deeper. Lead with the finding. Show the contributor and date when available. Put related notes, links and earlier contributions on the record. A short note can stand alone. Leave judgments about relevance and age to the reader and agent.
- **Follow-up** — Offer “Ask about this” next to the finding. Open an editable composer with the recipient, a removable reference and the destination visible. Distinguish continuing a conversation from starting a linked chat. Preserve the existing draft and return position. Opening a result never sends a message.
- **Profiles** — Show access for the selected role. Expand connections, instructions, tools, skills and runtime details in place. Display specialist roles, declared relationships, tools, skills, scripts, schedules and resource access from installation metadata.
- **Activity** — Group turns by chat. Keep independent executions visible. Link to the exact contributing turn when the viewer can open it. Keep a shared finding readable without revealing a private conversation or its title.
- **Schedules** — Distinguish the agent doing the work from who manages the schedule. Show where results go. Reuse existing timing, pause and history controls. Allow a quiet workspace destination independently of chat delivery.

## Review

Check both themes at 390, 768 and 1440px. Verify keyboard focus, contrast, reduced motion and empty, streaming, structured, failed and denied states. Wrap titles and contain overflow within tables and code.
