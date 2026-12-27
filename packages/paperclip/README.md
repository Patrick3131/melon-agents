# Optional Paperclip adapter

Install `@melon/paperclip` only in a Paperclip receiver. The package uses Node's built-in SQLite support. It opens no listener and registers no agents on import. Native Eve chats, schedules and delegation run independently.

1. Supply a private HTTPS listener and a trusted map of paths to installed roles. Each route has a unique Paperclip agent ID and webhook key. Pass the map and your delivery function to `webhook(routes, deliver)`. The callback receives the matched route, verified wake and request headers. Return an HTTP status.
2. Use `paperclip({ origin, agentKey })` for the board API. Supply `connect({ ticket, assignment })` returning `eveClient({ endpoint, authorization })` for the corresponding Eve A2A principal. Bind the principal to the installed role and ticket. Keep identity mappings, credentials and authorization in the installation.
3. For `chatTurn`, pass `role`, `identity` (companyId, agentId, chatUserId, operatorId), `wake`, `api`, a persistent SQLite path `database` and `connect`. A thread and generation use one Eve context. Only an authenticated user comment from the current run is delivered.
4. Opt into `assignmentTurn` separately. It also needs the mapped projectId. A directly assigned private issue has an independent context and returns to the user for review. Child issues return null for the installation to handle separately.

Eve owns conversation history and deduplicates messages by authenticated caller and message ID. A retry of a working turn should use the original ID. The adapter records delivery state before publishing to Paperclip. A 409 after an uncertain board write requires reconciliation against the board before resuming.

For multi-run issue checkouts, `assignmentReceipts({ db, grant, api, ready, beforeClose })` records task IDs and checkout transfers on an open SQLite connection. Close the returned handle after use. The installation can supply a readiness predicate, review a result at completion and record its own side effects before closing the issue. Cancel pending work through the same scoped receipt.

Run `node --test packages/paperclip/adapter.test.mjs` from the repository root.
