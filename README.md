# Melon Agents

Open-source AI agents for marketing and sales teams, built by [Melon Labs](https://melonlabs.ai/).

Automate a recurring check. Review the evidence, see what the agent couldn’t verify and decide where to act. Run it locally, self-host the dashboard or connect it to Claude or Codex.

![A stack of ads passes through a magnifying glass and becomes a checklist of results.](assets/melon-agents.webp)

## Available agents

| Agent | Give it | Get back |
| --- | --- | --- |
| [Ad destination audit](agents/ad-destination-audit/README.md) | Advertiser domains | Active Meta ads that lead to missing pages, unavailable products or mismatched offers. [See an example report](agents/ad-destination-audit/README.md#example-report). |
| [Brand Partnerships](agents/brand-partner/README.md) | A creator profile, brand name or inbound offer in Slack or the dashboard | A fit assessment, contact options, meeting questions or an editable pitch. [See an example pitch](agents/brand-partner/README.md#example-pitch). |
| [LinkedIn Competitor Tracker](agents/linkedin-competitor-tracker/README.md) | LinkedIn profiles or company pages and an optional monitoring focus | People who comment or react across accounts, with links to the posts. [See a simulated week](agents/linkedin-competitor-tracker/README.md#a-week-watching-five-accounts). |

## Get started

[Follow the setup guide](deployment/GETTING_STARTED.md) or [copy a prompt for Claude or Codex](deployment/GETTING_STARTED.md#setup-prompt-for-claude-or-codex). Try a saved example without API keys before connecting live data.

- **CLI** — Run one agent from your terminal and save its JSON output.
- **MCP** — Ask an AI assistant to start a run and check its progress through [Eve](https://eve.dev/).
- **[Dashboard](deployment/GETTING_STARTED.md#dashboard)** — Review results, inspect tool calls and see which agents worked on each run.

## Add an agent

For a podcast researcher, start with one Eve agent and an example episode. Give it a goal and let it choose how to research the guest.

1. Use the [agent and team generator](packages/agent-scaffold/README.md#create-a-role-or-team), run `npm run check:definitions` and [register the installation](packages/dashboard/README.md#add-an-agent). The host supplies the profile, chats and workspace views.
2. Connect external services through Eve MCP with each caller’s grant. Use a local tool for app logic. Keep reusable guidance in skills and give distinct work to a specialist when useful.
3. Keep notes in Markdown, guest lists in a structured table and conversations in Eve. Share resources explicitly when adding a teammate. Group membership controls navigation.
4. Try one chat. For recurring work, enable [workspace jobs](packages/agent-runtime/tools/workspace-jobs.ts) and check what the scheduled identity can access.

## Contribute

[Find the right package](packages/README.md) for agent definitions, Eve execution, external services and dashboard changes.

What do you check every week? [Suggest an agent](https://github.com/Patrick3131/melon-agents/issues/new?template=agent-idea.yml) and tell us what decision the result should help you make.

[Report a bug](https://github.com/Patrick3131/melon-agents/issues/new?template=bug-report.yml) or [browse open issues](https://github.com/Patrick3131/melon-agents/issues). Use [focused checks](TESTING.md) during development and run `npm run check` before submitting changes. Keep credentials and client data private.

## Work with Melon Labs

Want these checks to run across client accounts every week? We can connect your tools, schedule and monitor runs, and deliver findings to the people who can fix them.

[Discuss your workflow with Melon Labs →](https://melonlabs.ai/services/automation)

## License

[Apache 2.0](LICENSE). The dashboard's Shimmer component retains its [MIT license](packages/dashboard/components/ui/beautiful-ui.LICENSE).

## Shared research tools

Use [Ad Library](packages/tool-providers/src/providers/melon-data/ad-library.ts) or [Reddit](packages/tool-providers/src/providers/melon-data/reddit.ts) as an example. Import the definition, operation and formatter from `@melonlabs/melon-data`. Pass the configured service and abort signal into the operation. Return structured evidence from `execute` and compact text from `toModelOutput`. Verify direct model text and workflow data separately. Keep one Eve tool per file and select callers in the host resolver.

Roles can opt into `@melon/agent-runtime/workflow` and its named `workflowGuide`. Use regular Eve tasks when a parent needs to resume a child or inspect its history. Workflows are useful inside a specialist for filtering and comparing results. Keep grants and the runtime catalog aligned.
