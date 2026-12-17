# LinkedIn Competitor Tracker

Who keeps showing up in the comments on your competitors’ LinkedIn posts? Give the tracker up to ten profiles or company pages. Review each person once, with links to the posts where they commented or reacted.

**[Read the full Melon Labs case study · How we narrowed 278 LinkedIn profiles to 37 for review](https://melonlabs.ai/agents/linkedin-competitor-tracker)**

![Two LinkedIn posts lead to three people. The woman with glasses appears on both posts.](assets/linkedin-audience-overlap.webp)

## Case study · Clinical evaluation software

We sampled six posts from five LinkedIn accounts to find people who might update clinical evaluation reports at medical device manufacturers.

| What we found | Profiles |
| --- | ---: |
| People who commented or reacted, counted once | 278 |
| Headlines mentioning regulatory, clinical or quality work | 101 |
| Of those 101, headlines that also included a leadership term | 37 |

Only **five of the 37** engaged across multiple accounts. Filtering for repeat engagement alone would have missed 32 people worth reviewing. The next step is to check who works at a manufacturer and owns the reporting process.

## How LinkedIn monitoring works

Tell the coordinator who to watch and which topics matter. It screens new accounts and runs an initial check. Recurring checks start only when you ask for a schedule.

```mermaid
flowchart TD
    chat["Slack or dashboard chat"] --> coordinator["Tracker coordinator"]
    coordinator -->|Schedule a check| schedule["Eve scheduler"]
    coordinator -->|Initial or manual check| check["Check watched LinkedIn accounts"]
    schedule -->|When due| check
    check --> collect["Read posts, comments and reactions<br/>via Monid"]
    collect --> history[("Saved posts and engagement history")]
    history --> results["Results and CSV export"]
    history -->|When an update is due| digest["Coordinator summarizes findings"]
    digest --> reply["Chat reply or Slack digest"]
```

Each check looks for new posts and revisits recent ones for three days. The tracker groups activity by person. Quiet recurring checks can finish without a Slack message. A scheduled report reads saved results without making new Monid calls.

In chat, the coordinator can ask the **Web Researcher** to suggest a focus from your website or the **Post Analyst** to compare saved posts against that focus.

## Try it with your own watchlist

[Start the dashboard](../../deployment/GETTING_STARTED.md#dashboard) with a configured model and `MONID_API_KEY`. Paste two LinkedIn URLs into chat and add a request like this.

> Watch these accounts for discussions about clinical evaluation. Highlight people in regulatory affairs who comment on literature screening.

[Configure Slack delivery](OPERATIONS.md#install-linkedin-tracker) and ask “Check every weekday at 9 am Berlin time.” All authorized conversations share the watchlist, focus and results.

Open **Results → People** to filter by first or last discovery date and export a CSV. [Coverage depends on the available posts and participants](OPERATIONS.md#limits-and-failure-handling).

## Planned integration

A separate enrichment step would verify employers, ask Company Researcher for company context and hand reviewed records to Process. Today the tracker stops at discovery and review.

## One agent or a complete system.

Start with one agent or let us build a complete system around your business. We design, integrate, host and maintain AI agents that work together across your existing tools.

[Discuss your workflow](https://calendar.app.google/KDBwRWdc9KdxNMEr5) · [Explore our AI development services](https://melonlabs.ai/services/ai-agents)
