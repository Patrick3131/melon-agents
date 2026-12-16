# LinkedIn Competitor Tracker

One installation has one watchlist, monitoring focus, automatic check schedule and engagement history. Authorized channels work with those same records. Each conversation keeps its own messages. Scheduled reports go to the configured destination. Mention the bot with a LinkedIn profile or company URL to start. Add a sentence about the topics you care about if useful. Any member of the configured channel can add or remove profiles, pause checks or request a refresh. A single post URL requests a separate one-off preview.

Use **+** in the local Chats sidebar for a dashboard-only chat. Open an existing Slack thread in Chats to continue that thread. The agent sees your dashboard message and replies in the original Slack thread. Anyone who can read the thread can see the reply. Continue in either place.

While a specialist works, Slack shows a progress message in the thread. The answer replaces it when ready. The researcher uses Melon Data for page reads, saved pages, interaction and web answers.

## Checks and reports

Saving a profile runs an initial check and keeps the existing schedule. **Off** means there is no recurring check. **Paused** keeps the timing for later. **Active** means the tracker checks saved profiles on schedule. If setup is incomplete, the tracker shows the blocker. Ask “Check weekdays at 9 am Berlin time” to start automatic checks.

Ask “Check the watchlist once in 30 minutes” or “Check once tomorrow at 09:00 Berlin time” to collect fresh LinkedIn data later. A one-time check sends a result even when nothing changes. It can coexist with a recurring schedule, including a paused one. Ask to move or cancel the pending check separately.

Ask “Every Friday at 09:00 Berlin time, summarize new participants from the last seven days using saved results” for an independent Slack report. It works while checks are off, reports gaps in coverage and makes no Monid requests. Pausing checks leaves reports in place.

Open **Schedules** in the local dashboard for all available agents. In Chats and Agents the same tab shows only the selected agent’s tasks across its conversations. See saved accounts in **Chats → Results → Watchlist**. Only configured one-time and recurring checks have schedule rows. Use the chat icon to change automatic checks or the **…** button to pause, reschedule, resume or remove an individual report.

## Reviewing saved data

Select the tracker in the Chats sidebar. You can review saved results and shared files before opening a thread. **Watchlist** shows saved accounts, automatic check status and the last watchlist check. Edit monitoring focus in **Workspace**. **Results** shows everyone in the saved history once, with links to their profile and a source post when available. Switch to **Posts** for published dates and engagement counts. People are ordered by the last newly discovered engagement. First seen and Last seen use the tracker’s discovery time, which can differ from when someone reacted or commented. Filter either date using local calendar days. CSV exports include UTC timestamps. Search and sort across the full list. Refresh reads saved data without contacting Monid. **Chat** and **Activity** stay specific to the conversation.

## Working files

The coordinator and both specialists have sandboxed Bash, file reading, writing and editing, glob and grep. Each specialist works in its own task and can also use Code Mode. The coordinator’s scratch files belong to the conversation. Use the focus editor for shared preferences. Scheduled digests use read-only tracker data.

## Compare conversations

Try “Which posts actually discuss literature screening, and who commented on the process?” The analyst can read the stored text beyond the report excerpt and compare several posts. It explains a direct, adjacent, unrelated or unclear match to the saved focus. A recruiting post mentioning clinical evaluation gives weaker evidence about screening than a post explaining how reviewers resolve conflicting decisions.

The tracker checks each saved excerpt against the original stored text. A post edit or focus change invalidates the interpretation. New reactions alone leave it reusable. The coordinator considers each person’s own comments and headline separately. It can still report engagement if post text is unavailable.

## Initial check

The coordinator checks the post feed before saving a new profile. It reports the latest observed post and the median total reactions across up to five posts in the last 90 days. Other authors’ identifiable reshares and duplicate activities are excluded. Fewer than three measured posts are a small sample. With a median of five reactions or fewer, missing counts, or no recent posts, the tracker holds the account out of the watchlist. Ask to include a flagged account anyway to override when posts are available. An empty or failed response cannot prove inactivity.

## What each check reads

The tracker checks each feed once. It looks for new posts and revisits recent posts for three days. It skips zero counts and reuses complete results for up to 48 hours when counts match. A change in who reacted may take longer to appear if the total stays the same. After a pause, the tracker can catch up on unseen posts still visible on the first feed page within 90 days of publication.

## Suggest a focus from a website

Mention the tracker with “Use https://www.flinn.ai to suggest an ideal customer profile for our monitoring.” The coordinator can ask the shared Web Researcher to check public pages, cite its sources and separate company claims from suggested targeting. Follow up in the same thread to refine the proposal. For example, “Which roles would you prioritize for clinical evaluation?” The researcher can reuse its previous task and working files.

Say “Save that focus” to apply the proposal. This updates the shared brief. It leaves the watchlist and schedule unchanged. Scheduled digests use saved observations and never launch web research.

## Monitoring focus

Tell the coordinator who matters in a sentence or two. All authorized connections share one optional `monitoring-focus.md` file. Edit it in the agent’s Workspace tab or from a Slack conversation in Chats. The brief informs the coordinator’s highlights and the post analyst’s interpretation. Everyone stays available, including participants whose roles are unknown.

The tracker ranks people before paging through results. It considers participation across accounts, previous observations, number of posts and comment evidence. Someone who both comments and reacts appears in both breakdowns and counts once toward the total. These signals do not establish purchase intent.

## Examples for a medical device software team

- “Watch these two profiles. We're interested in clinical evaluation and literature screening.”
- “Focus on regulatory affairs specialists at European medical device manufacturers.”
- “Who interacted with at least two of these profiles in the last 30 days?”
- “Which posts attracted people whose headline mentions regulatory affairs?”
- “Check weekdays at 9 am Berlin time.”
- “Pause monitoring.”
- “Resume checks.”
- “Remove the schedule and keep the watchlist.”

Reply in the same thread without another mention. The coordinator can use the post analyst when a post needs interpretation. Participant counts and dates come from stored observations. Results are limited to what the provider returns. A reaction establishes participation only.

The first refresh covers up to five eligible posts per profile. Recurring checks start only when requested. Ask for a time and timezone in Slack. Each check revisits recent posts for three days. A change or collection failure can start a new Slack thread. No company or person enrichment, automatic outreach or CRM writes.

See [operations](OPERATIONS.md) for access, data coverage and synthetic checks.
