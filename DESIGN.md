# Melon dashboard design system

Studio and Agents share [components](packages/dashboard/components), [theme tokens](packages/dashboard/styles.css) and [chat styles](packages/dashboard/chat.css). Define each reusable style once in the package. Hosts supply content, permissions and actions.

## Foundations

| Element | Rule |
| --- | --- |
| Surfaces | Use `--bg` for the page, `--card` for panels and `--soft` for inset content. Separate groups with spacing or a thin `--border`. |
| Text | Use `--ink` for content and primary actions, `--muted` for metadata. Use Geist or system sans. Reserve monospace for code and IDs. |
| Type | Set labels at 12–13px, interface text at 14px, answers at 15px with 1.7 line height and conversation titles at 18px. |
| Color | Use `--accent` for links and selection, `--tint` for selected backgrounds and `--ring` for focus. Pair `--warning` and `--danger` with explicit text. |
| Shape | Use 8px gaps within controls and 16–24px between groups. Round controls by 6px, panels by 10px and the composer by 15px. Reserve shadows for raised surfaces. |

## Patterns

- **Chat** — Align answers and the docked composer in a centered 46rem column. Right-align user bubbles. Lead with the answer, cite sources inline and collapse tool activity. Enter sends. Shift + Enter adds a line.
- **Navigation** — Lead with the subject. Group turns by conversation and link each to its message. Keep standalone reports wide. Preserve drafts and reading position.
- **Files** — Show the audience before editing. Preview Markdown beside chat or full-screen on phones. Preserve both drafts on conflict.
- **Feedback** — Show progress and Stop during work. On failure, retain verified results and offer a next step. Keep private details out of errors.

## Review

Check both themes at 390, 768 and 1440px. Verify keyboard focus, contrast, reduced motion and empty, streaming, structured, failed and denied states. Wrap titles and contain overflow within tables and code.
