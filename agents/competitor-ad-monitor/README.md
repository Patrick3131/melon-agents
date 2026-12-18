# Competitor Ad Monitor

Which competitors changed their pitch to your buyers? Tell the coordinator what you sell and who buys it. It can research competitors, suggest phrases buyers use and check public Meta and LinkedIn ads in one market.

Try this in dashboard chat or mention the bot in Slack.

> We sell CRM to small US staffing agencies. We care about switching costs. Suggest three competitors and a few phrases for finding alternatives. Explain why each belongs on our watchlist.

Confirm the companies and market. The monitor resolves Meta domains and LinkedIn company URLs to page IDs. Keyword matches surface possible competitors separately. An unresolved domain leaves advertiser activity unknown. For a fresh LinkedIn search, ask for delivery dates to request extra detail when available. A library sighting alone cannot establish that an ad is running today. Ask for a first check to save a baseline. To enable recurring collection, ask “Check daily at 9 am Berlin time.” Follow up in the same Slack thread.

Try a follow-up that tests an idea without another collection.

> Using only saved ads, show me the strongest evidence that a competitor makes switching look easy. Quote the ad and link it. What could we test for a five-person staffing agency?

## Example digest

Illustrative US results, 18 December.

> Beacon changed “For recruiters” to “For staffing agencies with 10–50 recruiters.” That's the segment we discussed. Four newly observed Northstar ads offer 500 free imports. We could test showing a first import in our demo.
>
> Four newly observed ads, one headline edit. Seven advertiser checks complete and one sampled. Ask to see the before and after copy.

Ask “Show the original ads”, “Which checks failed?” or “Pause the schedule”. The coordinator can retrieve older checks, revise your shared brief and retry a failed watch.

## Coverage

A sighting establishes what the library returned. It cannot establish performance, launch dates, targeting settings or whether missing ads stopped. Samples may miss campaigns. The monitor compares available copy, calls to action and destination URLs. It does not inspect landing page contents or compare media files.

[Setup, access, limits and verification](OPERATIONS.md)

## Explore before subscribing

> Our website is pipedrive.com. Which alternatives should we monitor in the US? Show recent ads, explain who each product serves and save the evidence in a shared report. Leave the watchlist unchanged.

The coordinator can search public ads by keyword, company or advertiser ID without creating a watch or changing the comparison baseline. A public web researcher can investigate alternatives independently. Ad pages are samples. A matching keyword alone does not establish a competitor's identity.

## Compare saved checks

> Compare our last two checks. Count unique ads offering free migration by advertiser. Explain the denominators and missing evidence. Save the report and a short script we can reuse.

The coordinator can answer directly or delegate a deeper investigation to the **Ad intelligence analyst**. Delegation gives the analyst a separate conversation for detailed work. It can take longer. If you want an independent review, try this request.

> Ask the ad analyst to look for evidence against our switching-cost hypothesis. Use the last two saved checks only. Save the evidence in a shared note and tell me what would change your recommendation.

The analyst can read the brief, investigate fresh ads and use the same team documents as the coordinator. Among the agents, only the coordinator can change the brief, watchlist or schedule and reply in Slack. The public web researcher has separate scratch files. Scheduled checks run independently of both specialists.

Both roles can export one or two saved checks to private session files and analyze them with shell scripts and jq. Team documents under `/workspace/documents` persist across conversations. Ask for a dated report or a snapshot of selected evidence to keep a one-off investigation. A future session can export the original run IDs again and reuse the script. Keep confidential information out of shared files.

## Find the team's decisions

In the local dashboard, open **Workspace → Documents → Team brief** to edit the confirmed company, buyers and preferences. The brief holds up to 4,000 characters. Ask the coordinator to update it in Slack or edit it directly. Reopen the latest version if someone else saved first.

**Documents** holds the reasoning. Start at `CONTEXT.md`. A decision note can explain why a rival matters, link a dated observation, name an uncertainty and suggest what would change the recommendation. Use **Data** to verify active watches, the last ten checks and up to 100 changes from the latest check. **Schedules** shows the existing daily check and links to chat for edits.

Open **Agent → Skills → Analyze** to inspect the role-specific guide and copy the bundled `scripts/analyze.sh`. The optional Eve analysis skill counts known and missing copy, overlaps and phrase matches by advertiser and network. Both roles can adapt a copy in scratch or write another script. Save useful versions in `documents/scripts/` with an example command. Review shared scripts before running them with a fresh export. A script or note cannot activate monitoring.
