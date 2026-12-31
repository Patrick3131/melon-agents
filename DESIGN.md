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
- **Actions** — Keep labels for primary actions and decisions. Use `IconAction` for familiar utilities such as download, copy and pin. Give each a specific accessible name and a hint on hover or keyboard focus. Keep targets at least 32px across and 44px for touch. Show the export format on touchscreens.
- **Feedback** — Show progress and Stop during work. On failure, retain verified results and offer a next step. Keep private details out of errors.

## Shared work across agents

Use the same sidebar destinations on desktop and in the phone drawer. Keep All chats & runs and All agents visible. Expand teams without changing the open page. Search the authorized catalog, chat subjects and files from one place. Fetch full details only for the selected item.

- **Connected services** — Prefer MCP discovery for internal service actions. In agent details, show the service, connected workspace and available actions for the current caller. In Activity, identify the service and operation once. Distinguish an unavailable connection from an empty result. Never expose credentials or private scopes.
- **Teams** — Put Chats & runs, Files & tables, Schedules, members and five recent conversations inside each team. On phones, show the file and table list before opening a document. Give independent agents their own links. Show each team’s files and sheets in the workspace explorer. Keep multiple folders expanded, remember the selected item and generate read-only `TEAM.md` from authorized profiles on demand.
- **Resources** — Show the audience by name. Combine registrations only when their owners mark them shared, load them on demand and open a linked item without search controls. Keep tool and skill counts on Agent and connection setup one level deeper. Lead with the finding. Show the contributor and date when available. Put related notes, links and earlier contributions on the record. A short note can stand alone. Leave judgments about relevance and age to the reader and agent.
- **Follow-up** — Offer “Ask about this” next to the finding. Open an editable composer with the recipient, a removable reference and the destination visible. Distinguish continuing a conversation from starting a linked chat. Preserve the existing draft and return position. Opening a result never sends a message.
- **Agent selection** — Show each agent’s published purpose before the operator chooses. Keep profile inspection and starting a chat distinct. Prefer the main agent for a task it covers directly.
- **Profiles** — Show access for the selected role. Expand connections, instructions, tools, skills and runtime details in place. Display specialist roles, declared relationships, tools, skills, scripts, schedules and resource access from installation metadata.
- **Activity** — Group turns by chat. Identify read-only conversations before opening them and show where to reply. Keep independent executions visible. Link to the exact contributing turn when the viewer can open it. Keep a shared finding readable without revealing a private conversation or its title.
- **Schedules** — Distinguish the agent doing the work from who manages the schedule. Start new schedules in an editable chat with an eligible agent. Show where results go. Reuse existing timing, pause and history controls. Allow a quiet workspace destination independently of chat delivery.

## Review

Check both themes at 390, 768 and 1440px. Verify keyboard focus, contrast, reduced motion and empty, streaming, structured, failed and denied states. Wrap titles and contain overflow within tables and code.

For a team workspace, open Files directly at the shared root. Show connected items at their authorised workspace paths and activity in Tables. On each agent profile, render role lessons inline under Instructions and link directly to the file in the workspace. Keep empty lessons to one line. For standalone installations, group instructions by agent and display lessons beside their role definition.

A knowledge source can set `explorer.parent` to a visible folder ID and optionally `explorer.directory` to a relative folder within it. This changes presentation only. Keep the original reader, permissions and deep link. If the parent is unavailable, show the authorized resource at the root.
