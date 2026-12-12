# Melon Agents

Open-source AI agents for marketing and sales teams, built by [Melon Labs](https://melonlabs.ai/). Run a single agent on your machine, connect it to Claude or Codex, or inspect its work in the dashboard.

![Product ads pass through a magnifying glass and become a report with checks, errors and warnings.](assets/melon-agents.webp)

## Available agents

| Agent | Give it | Get back |
| --- | --- | --- |
| [Ad destination audit](agents/ad-destination-audit/README.md) | Advertiser domains | Active Meta ads that lead to missing pages, unavailable products or mismatched offers, with evidence for each finding |

## Get started

[Follow the setup guide](GETTING_STARTED.md) or [copy a prompt for Claude or Codex](GETTING_STARTED.md#setup-prompt-for-claude-or-codex). Start with a saved example to see the report without API keys.

- **CLI** — Run one agent from your terminal and save its JSON output.
- **MCP** — Ask an AI assistant to start a run and check its progress through [Eve](https://eve.dev/).
- **Dashboard** — Explore findings, tool calls and token usage across runs.

## Contribute

Which task do you repeat every week? [Suggest an agent](https://github.com/Patrick3131/melon-agents/issues/new?template=agent-idea.yml) and tell us what decision the result should help you make.

[Report a bug](https://github.com/Patrick3131/melon-agents/issues/new?template=bug-report.yml) or [browse open issues](https://github.com/Patrick3131/melon-agents/issues). Pull requests are welcome. Run `npx turbo run lint typecheck test` before submitting changes. Keep credentials and client data private.

## Work with Melon Labs

Need an agent connected to your accounts, scheduled across clients or delivered into your team's existing tools? [Talk to Melon Labs about your workflow](https://melonlabs.ai/services/automation).

## License

[Apache 2.0](LICENSE). The dashboard's Shimmer component retains its [MIT license](packages/dashboard/components/ui/beautiful-ui.LICENSE).
