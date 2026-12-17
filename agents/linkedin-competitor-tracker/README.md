# LinkedIn Competitor Tracker

Who keeps showing up in the comments on your competitors’ LinkedIn posts? Give the tracker up to ten profiles or company pages. Review each person once, with links to the posts where they commented or reacted.

![Two LinkedIn posts lead to three people. The woman with glasses appears on both posts.](assets/linkedin-audience-overlap.webp)

## Case study · Clinical evaluation software

The brief was to find regulatory and clinical affairs teams at European medical device manufacturers discussing literature screening.

We ran the tracker against a simulated week of activity across five accounts. Monday’s check found 76 people. By Sunday, the tracker had found **44 more**. Of the 120 people, 13 returned on a later day and six appeared across accounts.

| Example headline | What the tracker found | Review decision |
| --- | --- | --- |
| Clinical Evaluation Manager | Asked once how to document a literature search | Review first. The question describes a task the software handles. |
| Director of Regulatory Affairs | Appeared on two accounts, once with a like and once with a comment on guidance | Check the employer and read the guidance in context. |
| Independent regulatory consultant | Reacted on six days across five accounts | Set aside. The brief targets in-house teams. |

A headline can be out of date. Participation alone tells you little about buying intent.

The 64 simulated requests would cost **about $0.18** at the Monid rates we checked on 16 December 2026, excluding hosting and model use. [Replay the week offline and check the math](OPERATIONS.md#replay-the-example-week).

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
