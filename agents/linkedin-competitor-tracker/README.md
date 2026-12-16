# LinkedIn Competitor Tracker

One installation has one watchlist, monitoring focus, schedule and engagement history. Authorized channels work with those same records. Each conversation keeps its own messages. Scheduled reports go to the configured destination. Mention the bot with a LinkedIn profile or company URL to start. Add a sentence about the topics you care about if useful. Any member of the configured channel can add or remove profiles, pause checks or request a refresh. A single post URL requests a separate one-off preview.

## Initial check

The coordinator checks the post feed before saving a new profile. It reports the latest observed post and the median total reactions across up to five posts in the last 90 days. Other authors’ identifiable reshares and duplicate activities are excluded. Fewer than three measured posts are a small sample. With a median of five reactions or fewer, missing counts, or no recent posts, the tracker holds the account out of the watchlist. Ask to include a flagged account anyway to override when posts are available. An empty or failed response cannot prove inactivity.

## What each check reads

The tracker checks each feed once. It looks for new posts and revisits recent posts for three days. It skips zero counts and reuses complete results for up to 48 hours when counts match. A change in who reacted may take longer to appear if the total stays the same. After a pause, the tracker can catch up on unseen posts still visible on the first feed page within 90 days of publication.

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
