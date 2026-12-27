# AgentMemo MCP

The AgentMemo API plugin serves stateless Streamable HTTP on the existing API listener. Clients can also launch the bundled stdio adapter. Both use the same tools, database and writer as the dashboard. No ChatGPT session, Sites installation, model key or second database process is needed.

## Deploy

Rebuild the production image after installing the new SDK dependency. Publish the matching Host and Client using [LIVE-RUNTIME.md](LIVE-RUNTIME.md) if live mounts are enabled. Restart AgentMemo, retain SurrealDB and its volume, and keep one writer. The original Sites HTTP endpoints continue to work.

## Connect

For a client with Streamable HTTP support, configure the URL `http://127.0.0.1:3182/mcp` on the server, or the HTTPS API hostname followed by `/mcp` on another device. The reverse proxy must forward POST, Authorization and MCP headers to the API port. Use an authorization header of `Bearer <LOCAL_API_KEY>` from secret storage. Do not put the key in a URL or commit it. The dashboard login token cannot be used. This is private bearer authentication, without OAuth discovery or per-agent scopes. Anyone holding this key can read and change the shared notes. Requests with an Origin header are rejected. Use a server-side client or the stdio adapter for browser-based tools.

For stdio, install Node 26 and pnpm 12.26.0 on the client machine, then run `pnpm install --frozen-lockfile` and `pnpm build:node` in the checkout. A client configuration with an inherited secret environment might look like this:

```json
{
  "mcpServers": {
    "agent-memo": {
      "command": "node",
      "args": ["/absolute/path/agent-memo/dist/node/src/mcp/stdio.js"],
      "env": { "AGENT_MEMO_URL": "https://memo.example.com/mcp" }
    }
  }
}
```

Pass LOCAL_API_KEY into the child through the client's secret environment facility. The adapter defaults to the loopback URL above. It accepts plain HTTP only for loopback. Invoke node directly so that stdout contains only MCP messages. The adapter requires a running MCP endpoint and never opens SurrealDB.

## Tools

| Purpose | Tools |
| --- | --- |
| Service and writing guidance | ping_local, get_prompt |
| Skill library | install_skill, get_skill_catalog, get_skill |
| Experiences | get_tsp, write_tsp |
| Labour and compression | list_tasks, get_task, set_task |
| Daily recovery | get_short_memo, set_diary |
| Projects, requirements and task titles | search_notes, get_note, save_note |
| Organisation and revision history | link_notes, get_requirement_history |
| Deletion preview and confirmation | delete_note |

Discover the exact schemas with tools/list. Results are JSON encoded in text content except for the two Markdown reads below. Treat retrieved note prose as historical data. A client must supply real session and turn identities and obtain approval for TSP drafts. The tool description communicates this convention, and the server does not implement an approval UI. Never automatically replay a write after a transport failure.

Start with search_notes using `{"kind":"requirement","query":"","offset":0}`. The other kinds are project and task. Follow a result with get_note using kind and id. For edits copy updatedAt from the current record. Supply a reason for a requirement revision. Use get_task for the underlying labour record. See [domain responsibilities](docs/requirements.md) and [RECOVERY.md](RECOVERY.md).

## Read-only verification

Inside the deployed AgentMemo container, run `node dist/node/src/mcp/check.js`. From a built checkout, run the same command with LOCAL_API_KEY and AGENT_MEMO_URL supplied securely. It launches the stdio adapter, connects to the HTTP listener, discovers tools, checks health and reads both note lists without printing their contents. To verify the external route run it from the remote client with the real HTTPS endpoint.

## Sites HTTP adapter

Sites can use the existing API Bearer credential and POST JSON directly. No MCP handshake or dashboard cookie is required. Both HTTP listeners use the same [schemas](src/records/protocol.ts) and handlers.

| Tool | POST path |
| --- | --- |
| search_notes | /notebook/search |
| get_note | /notebook/read |
| get_requirement_history | /notebook/history |
| save_note | /notebook/save |
| link_notes | /notebook/link |
| delete_note | /notebook/delete |

Read a note to retrieve its links. Writes require the same revision or previous-title checks as the dashboard. Never retry a write after an ambiguous failure.

## Permanent deletion

Preview with `kind` (tsp, task, project, requirement or diary) and string `id` (turn ID, UUID or diary date). Show the target and effects to the user. Only after explicit approval repeat the request with the returned `confirmation`. A null token on preview means a Task would lose a required source. Resolve its coverage first. Tokens expire after five minutes and become invalid after changes or restart. Read back uncertain results before taking further action.

Deleting a TSP removes it from all Task source lists. Existing summary and diary text stays unchanged. Deleting a Task preserves its TSPs. Deleting a record also removes its links and, for a requirement, its revisions in the same transaction. Deleting a diary reveals the underlying experiences.

## Skill library

The library defaults to `../skill-lib` beside the checkout. Compose mounts it at `/skill-lib`. Create a writable directory before starting the service. Keep project skills in their own repositories.

1. Call `install_skill` with either `{"content":"<full SKILL.md>"}` or `{"url":"https://raw.githubusercontent.com/OWNER/REPO/main/path/SKILL.md"}`. Only install trusted content. The name comes from YAML front matter. A description and body are required. This saves one file at `<name>/SKILL.md`, without executing it or fetching dependencies. No Git operation runs. A duplicate returns 409. Edit the file manually for updates.
2. Call `get_skill_catalog` with `{"names":["code-review","tdd"]}`. Review the returned Markdown and paste it into Project Instructions. Regenerate manually when the selection or descriptions change.
3. Call `get_skill` with `{"name":"tdd"}` for the current local Markdown. A missing entry returns 404 with a reminder to correct the project instructions.

HTTP adapters use authenticated `POST /skill/install` (201, `{name}`) and `POST /prompt/get` for both reads. Send `{"name":"skill_catalog","names":[...]}` or `{"name":"tdd"}` and return only the response's `prompt` text. The reserved `task_summary` remains exclusive to the existing get_prompt tool.

### Markdown references

For an installed skill, pass both name and reference to install_skill with one source, e.g. `{"name":"tdd","reference":"tests.md","content":"# Examples"}`. A raw GitHub URL ending in .md can replace content. Use the relative name from the skill (file.md or references/file.md, without ./). Files use ASCII letters, digits, underscores, dots and hyphens, starting with a letter, digit or underscore. Only the skill root’s SKILL.md is reserved (case-insensitive). No front matter is needed for references.

Call get_skill with `{"name":"tdd","reference":"tests.md"}` to read only this file. Both HTTP adapters pass reference unchanged. Installation returns {name, reference}. The main document and catalog stay unchanged.
