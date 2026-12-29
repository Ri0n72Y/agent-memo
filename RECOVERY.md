# Read-only recovery baseline

The service lets an agent resume work after losing its conversation context. The agent decides what matters and writes summaries explicitly. The service preserves the original turn references and reconstructs dated or task-specific views without calling a model.

## Recover with minimal context

AgentMemo stores external notes. When asked to recover from both sources, consult available Harness context and AgentMemo notes independently. Report any unavailable source.

1. Query get_board for the requested project, status or time period. Follow an exact Task ID with get_task only for missing detail. A null summary is valid.
2. To verify a historical conclusion, request `fields: ["summarized"]` with `includeTSP: false`, then retrieve the needed source with `get_tsp({turnId})`. A Turn ID identifies a record that can be revised, not an immutable revision.
3. Use `get_short_memo` for diary summaries only. Pass `{}` for yesterday and today, `{date}` for one day, or paired inclusive `{from,to}`. A missing diary returns null. For work progress use `get_board`.

## Repeatable checks on an existing private corpus

For raw days and paged queries use the Console or authenticated HTTP routes (`/short-memory/get` and `/tsp/get`). The MCP tools do not expose raw day selection or session pagination.

- Confirm health with `ping_local`. Pick a known task and compare the IDs and order of its expanded new records with its new list. Verify at least one summarized reference resolves by ID.
- Pick a day with a diary and known Task membership. Compare the diary and raw views. The diary omits raw prose, and the same related Task IDs should appear in both views on a stable corpus. Check one raw record against its direct lookup. A task's span covers all of its sources, including dates outside the selected day.
- Read two pages of a stable filtered query and check for duplicate or missing IDs against a larger single page. Reduce the date window or use TSP pagination on oversized responses.
- Keep private IDs, prose, tokens and responses out of this public repository. Never run acceptance writers against a live corpus.

These reads are live queries across several calls. Concurrent edits can change the result. An existing diary can predate a correction or backfill. Consult raw records when freshness matters. The dashboard and API also support writes with their normal credentials. This procedure does not grant or enforce a read-only role.
