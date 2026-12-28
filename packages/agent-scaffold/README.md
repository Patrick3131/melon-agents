# Agent project generator

Use this package when changing what a newly generated agent looks like. Existing agents keep their own files. To change how all agents execute, see the [Eve runtime](../agent-runtime/README.md).

Import `spec` and `scaffold` from this package. The generator returns a map of paths relative to a new agent workspace. It never writes files or registers the package.

When changing the hosted or standalone package layout, generate a sample under agents/, build it with the repository packager and run the CLI with --help. Bump the package version and use npm pack to create an updated archive.

## Create a role or team

Follow the [Melon Brain design guide](https://github.com/Patrick3131/melon-brain/blob/main/playbooks/build-an-agent.md). Keep Eve's installation paths. A standalone or lead definition lives at `agents/<id>/agent.md`. A local specialist uses `agents/<id>/agent/subagents/<local_name>/agent.md`. Teams use `teams/<id>/team.md`. Keep optional reference material beside the owning document in `references/`. Use relative Markdown links such as `[examples](references/examples.md)`.

Run from the Melon Agents root. The CLI writes new folders exclusively. It does not install dependencies, register roles, grant access or deploy anything.

```sh
npm run create-agent -- /tmp/triage.json
npm run create-agent -- /tmp/reviewer.json triage
npm run create-team -- /tmp/support.json
```

For the first two commands supply a JSON spec like the following, changing the name and task for the specialist. The lead command produces a text-only Eve package. The specialist command produces a role and instructions adapter under the given parent. Wire its Eve agent entry, model, tools and registration in the parent.

```json
{
  "name": "triage",
  "description": "Identify the main issue in a ticket.",
  "instructions": "Return one sentence naming the reported issue. Flag missing evidence.",
  "example": "The app closes at login.",
  "expected": "Identifies a login crash.",
  "contrast": "It works again.",
  "contrastExpected": "States that no current issue was reported."
}
```

For the team, supply registered role paths in a JSON spec. Membership describes colleagues and never grants access.

```json
{
  "id": "support",
  "name": "Support",
  "members": ["agents/triage", "agents/triage/agent/subagents/reviewer"],
  "mission": "Identify product issues.",
  "objectives": "Give the operator a verified summary.",
  "collaboration": "Triage summarizes. The reviewer checks ambiguous findings.",
  "references": "Use the supplied tickets."
}
```

## Edit and migrate

1. Edit the Markdown. The two frontmatter lines are `name`, then `description` for agents or `members` for teams. Use a single line per value, a JSON array for members and JSON quoting for text with special characters. Keep the generated headings in order. Use level three or deeper for subsections.
2. Remove the exact migrated role from the root legacy list. Run `npm run check:definitions -- --write` and commit the Markdown and generated JSON together. The JSON is a build input so bundled code never needs to read a writable prompt file. Keep private operational records out of the bundle.
3. Use the generated name and description in the catalog. Pass the role, optional authorized team and stable principles to `roleContext` from `@melon/agent-contract`. Use its systemInstructions for Eve and its files for an authorized read-only workspace view. Mount approved references separately. Append the current assignment and changing records to history or retrieve them with tools.
4. Verify the resulting behavior with the example and contrasting case. The [format checks](../agent-standards/README.md#role-definitions) check shape and generated data. Review the actual tool grants, access and handoffs separately.
