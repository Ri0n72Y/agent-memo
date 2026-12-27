# Read-only recovery baseline

The service lets an agent resume work after losing its conversation context. The agent decides what matters and writes summaries explicitly. The service preserves the original turn references and reconstructs dated or task-specific views without calling a model.

## Recover with minimal context

AgentMemo stores external notes. When asked to recover from both sources, consult available Harness context and AgentMemo notes independently. Report any unavailable source.

1. For a known task, call `get_task` with `fields: ["summary", "new"]`. Read the summary and the expanded uncompressed experiences. A null summary is valid. For a missing ID, page through `list_tasks` with the returned UUID cursor. Its default order is by UUID, not recent activity.
2. To verify a historical conclusion, request `fields: ["summarized"]` with `includeTSP: false`, then retrieve the needed source with `get_tsp({turnId})`. Alternatively inspect one session or a bounded source/time range. A Turn ID identifies a record that can be revised, not an immutable revision.
3. For a daily view, call `get_short_memo` with `{}` to read yesterday and today in the configured zone. Today is raw by default. Explicit dates prefer diaries. Request `format: "json"` for structured references and `raw: true` for the original records. Treat `needsDiary` as informational during inspection.

## Repeatable checks on an existing private corpus

- Confirm health with `ping_local`. Pick a known task and compare the IDs and order of its expanded new records with its new list. Verify at least one summarized reference resolves by ID.
- Pick a day with a diary and known Task membership. Compare the diary and raw views. The diary omits raw prose, and the same related Task IDs should appear in both views on a stable corpus. Check one raw record against its direct lookup. A task's span covers all of its sources, including dates outside the selected day.
- Read two pages of a stable filtered query and check for duplicate or missing IDs against a larger single page. Reduce the date window or use TSP pagination on oversized responses.
- Keep private IDs, prose, tokens and responses out of this public repository. Never run acceptance writers against a live corpus.

These reads are live queries across several calls. Concurrent edits can change the result. An existing diary can predate a correction or backfill. Consult raw records when freshness matters. The dashboard and API also support writes with their normal credentials. This procedure does not grant or enforce a read-only role.
