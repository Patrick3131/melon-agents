# Web Researcher

Ask a public question and get findings with original URLs, short excerpts and unresolved gaps. Try the [sample question](examples/input.json) in a Studio dashboard conversation.

The direct researcher can read saved results and process them with Python 3, JavaScript or Bash in its session sandbox. Use the web tools for retrieval. It has no project workspace, company knowledge or Slack channel. The host chooses the model.

For delegated work, import `webResearcher` from `@melon/web-researcher/subagent` in the parent extension. Pass its session authorization function and optional model ID. Bind the returned agent and tools under the parent's existing `agent/subagents/web_researcher/` path. Use the same task ID for follow-ups. A parent can supply its own authorized tools and workspace bindings as Studio does.

See [operations](OPERATIONS.md) for installation and checks.
