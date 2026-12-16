# Where does this code belong?

The root [npm workspace list](../package.json) selects four shared packages. Use their public `@melon/…` imports across package boundaries.

| If you are changing… | Start here | Example |
| --- | --- | --- |
| What an agent accepts, returns or shows to clients | [Agent definitions and shared data](agent-contract/README.md) | Add a field to a results table |
| How several agents run in Eve | [Eve runtime](agent-runtime/README.md) | Schedule a task or bind a tool to a session |
| How an external service is called | [Tool providers](tool-providers/README.md) | Parse a response from a research API |
| What the user sees and interacts with | [Dashboard](dashboard/README.md) | Render a sortable results table |

For a new web tool, put the API request in [tool-providers](tool-providers/src/providers/), expose it to Eve in [agent-runtime](agent-runtime/tools/web/), then let the agent choose who may use it. Keep product rules and specialist prompts in [the owning agent](../agents/). Register installations and dashboard views in [deployment](../deployment/).

## Adding an agent

Register the installation in [agents.config.ts](../deployment/agents.config.ts). Only add a [custom view](../deployment/agent-views.config.ts) for a specialized report. The host derives workspace, chat, results and scheduling capabilities from the installation. Tool labels are optional display text. Agent instructions decide how to use tools.

Keep execution status and preparation phases in event data. Give tables and columns stable IDs so labels can change without altering sorting or filters. See the [runtime guide](../deployment/EVE_RUNTIME.md) and [boundary tests](../deployment/tests/boundaries.test.ts).

Shared packages import through public exports. The dashboard reads contracts. The runtime can use contracts and tool providers. Neither contracts nor providers depend on other shared packages. Each agent owns its own product logic.

## Where scripts live

Keep repository-wide agent packaging and verification in [scripts/agents](../scripts/agents/). Put application, agent and package scripts next to their owner. Shared integration scenarios and [test fixtures](../deployment/tests/fixtures/) live under deployment. Use the root npm commands to run them.

## Studio development packages

Local checkouts may also contain these independently packed Studio sources. They are outside the Melon Agents workspace, build and deployment. The standard checkout needs only the four packages above.

| Local directory | Used by Studio for |
| --- | --- |
| `agent-scaffold` | Generating the starter files for a new agent from a brief and examples |
| `coordinator` | Providing reusable instructions for discussing and executing a brief |
| `repository-tools` | Searching and editing permitted Git files, reviewing a diff and opening a draft pull request |

A scaffold produces files once. Each generated agent uses the contract to declare its inputs and outputs, and the runtime to execute work in Eve. Repository access belongs to Studio's project workspace. Installing an agent here grants it no Git access.
