# AgentMemo

**Existing installations** — Back up the database and stop both old containers. In production set `COMPOSE_PROJECT_NAME=agent-memo`, `MEMO_VOLUME_NAME` to the exact volume mounted at `/data` and `MEMO_VOLUME_EXTERNAL=true`. Verify the resolved volume before startup. Never run two databases on one volume or remove the production volume. Fresh installs and tests should omit both `MEMO_VOLUME_*` settings.

Private, harness-independent external note system. Node.js 26, pnpm 12.26.0, TypeScript, Cordis 4.2 Alpha, Hono, Zod, Axios, SurrealDB 4.0.2 / SurrealKV. Sites only forwards authenticated HTTP; the service is the note source of truth. This repository maintains the service independently. See [source history](ORIGIN.md).

[Amadeus product direction (中文)](docs/amadeus.md) — product principles, requirements and a cross-task reuse example.

Keep shared skills outside the checkout in `../skill-lib` (override with `SKILL_LIB_DIR`). Create the directory before starting Compose and allow the container user (UID 1000) to write there. Use [install_skill, get_skill_catalog and get_skill](MCP.md#skill-library) to install skills and Markdown references, prepare project instructions and read individual skills. The repository's own `.agents/skills` remains project-only.

[Standard MCP server](MCP.md) — connect an agent over Streamable HTTP at `/mcp` or launch the stdio adapter. Both use this service without a ChatGPT or Sites dependency.

Start at the repository root with `pnpm install --frozen-lockfile` and `pnpm check`. Build with `pnpm build:admin` and `pnpm build:host`. These commands do not publish a release.

For an existing deployment, keep the same parent directory for the new checkout so `../memory` resolves to the existing release directory. Verify absolute mounts and the Compose volume before switching. Preserve the private .env outside version control. Stop the old application writer before starting its replacement. No data import is required for this repository move.

- [Domain responsibilities and acceptance criteria](docs/requirements.md) — projects, requirements, tasks and references. Open the corresponding page in Console.
- [RECOVERY.md](RECOVERY.md): resume work and verify existing records without writing.
- [DEPLOYMENT.md](DEPLOYMENT.md): Docker Compose, migration from old JSON, restart, backup and cutover.
- [LIVE-RUNTIME.md](LIVE-RUNTIME.md): Cordis composition, explicit live updates and immutable release boundaries.
- [SHORT-MEMO.md](SHORT-MEMO.md): Task lazy compression, daily Diary and Recent notes, management panel and acceptance.
- [sites-prompt.md](sites-prompt.md): Sites forwarding contract, including TSP identity, metadata and pagination.
- [AGENTS.md](AGENTS.md): current engineering constraints.

## DeepSeek Harness (DSH)

Set `AGENT_MEMO_KEY` in DSH's credential store or the environment inherited by DSH. Use the raw value of Memo's `LOCAL_API_KEY` without the Bearer prefix. Keep secrets out of Git.

For automatic registration, editable per-turn drafts and the session summary sidebar, install [dsh-agent-memo](plugins/dsh-agent-memo/README.md). Skip the manual entry below when using the plugin.

With [DSH MCP Manager](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/mcp/mcp-manager) loaded, append this entry to the DSH loader patch (`cordis.patch.yml`). It preserves other MCP servers.

```yaml
- insert:
    - id: mcp-server-agent-memo
      name: '@deepseek-ai/dsh-mcp-manager/server'
      config:
        serverName: agent_memo
        transport: streamable-http
        url: http://127.0.0.1:3182/mcp
        headers:
          Authorization: 'Bearer ${credential:AGENT_MEMO_KEY}'
```

Use loopback only when DSH and Memo share a network namespace. For a separate desktop, replace the URL with `https://<your-api-host>/mcp` routed to the API on port 3182. Port 3183 serves the admin console.

Alternatively, add one server in DSH Settings → MCP using the same name, transport, URL and Authorization header. Configure it only once. Reload DSH, call `mcp__agent_memo__ping_local`, then run `get_board` with `{}` to verify read access.

## Runtime

Copy compose.env.example to .env; reuse existing LOCAL_API_KEY, choose independent SURREAL_PASS. Run from this directory:

```sh
mkdir -p ../skill-lib  # use the configured host directory if overridden
docker compose config --quiet
docker compose up -d --build --wait
```

On the Linux server, keep the named volume on SSD-backed Docker storage, put logical exports on the mounted HDD, and use `bash ops/backup.sh /actual/hdd/mountpoint` after migration. Both containers have bounded local logs; see DEPLOYMENT.md for disk checks, restore and systemd timer examples. Use the stable production project name `agent-memo`; test projects use separate names and credentials. For existing notes, follow the offline import steps in DEPLOYMENT.md instead of starting a new production service before migration. Database port is not published; API/admin host loopback ports 3182/3183 by default; optional compose.lan.yaml binds Dashboard to an explicit private IPv4 with a separate token. API bearer auth; Dashboard GET /?token=... exchanges the per-startup launch token for a signed cookie, then redirects to /. The independent token and signing key are generated in RAM on every process startup; retrieve the authorization URLs from the private startup console (Docker logs), never the DEBUG stream. Restart invalidates both old token and cookies. No configured admin secret. Blank ADMIN_PUBLIC_ORIGIN keeps loopback-only access; optional configured HTTPS Dashboard hostname can use the web-managed Tunnel, separate from the existing MCP hostname. See DEPLOYMENT.md. Do not paste credentials or expose raw logs.

All application resources and domain capabilities are Cordis components; the root startup entry only composes their lifecycles. Long-lived provider plugins remain active during compatible completed Host artifact reloads. TSP, Task, Recent notes and Diagnostics have paired Host/Client entries in src/plugins; standalone boot is separate. For frequent updates during active development, use the optional `compose.live.yaml` overlay and `ops/reload.sh` after the initial Cordis image build. The normal image remains self-contained. See [LIVE-RUNTIME.md](LIVE-RUNTIME.md) for the commands and limitations.

## Note model

TSP: one turn's experience, stable Snowflake string ID, sessionId/turn, summary, nullable source/timestamp, server-owned createdAt/updatedAt. Caller supplies identity; ordinary writes need no time. Optional timestamp overrides the creation time for historical experiences. All date-based reads use timestamp ?? createdAt; edits preserve creation time and refresh updatedAt only on a content change. Old records recover creation from ID allocation time; their prior revision time may be unknown. New TSP summary text is capped at 16 KiB UTF-8; existing imports preserve original text, identity and times; the retired project label is not part of the TSP model. Task: independent UUID, nullable summary, summarized and new reference arrays. New labor is accumulated without summarizing: the Agent creates a Task from its startup TSP, then passes existing Task IDs in write_tsp.taskIds for later related experiences. The server appends references atomically without storing Task IDs on TSPs; default reading expands new records; fields/includeTSP project actual fields and optionally expand references. Compression supplies the existing Task ID, nonempty summary and its complete covered summarized IDs, omitting new; the writer preserves every uncovered current reference. Full replacement (including new) is reserved for creation and deliberate regrouping. Diary: explicit date-keyed summary, replaceable without changing source records. Recent notes: yesterday’s diary or original TSPs plus today's raw TSPs by default; date/range/raw modes are available, including Task references on diary days. Default Markdown or explicit JSON avoids duplicate prose. The service renders Markdown without model calls. Tasks derive time spans from their effective source times and are linked to raw days with actual experiences. Agent and private Web panel share the same note operations; the home page is read-only. Requirements/project/asset indexing, vector search and graph queries are out of scope.

Offline import converts legacy Task JSON into the current Task format.

## Private frontend

The note panel is a React/TypeScript application in src/admin/ui, composed from locally maintained shadcn-style primitives. No CLI or external browser assets. Use pnpm 12.26.0, pinned by packageManager in package.json and shared by local installation, CI and Docker. Dependency build approval is recorded in pnpm-workspace.yaml. Run `pnpm install --frozen-lockfile` and `pnpm build:admin` plus `pnpm build:host` before starting the standalone server; Docker builds both faces automatically. See LIVE-RUNTIME.md for Vite watch and browser Cordis page-plugin replacement without document reload. Hono serves generated files after authorization; do not expose a separate Vite server. The homepage (/) opens Board (/board). The read-only daily view is at /short; TSP (/tsp), Task (/task), DEBUG (/debug) are sidebar routes. React Router owns navigation and applied URL filters (TSP metadata, Short date/range/raw, and chronological order). Dashboard lists default to latest first with an ascending option: TSP uses effective event time and Task uses its latest source time, both sorted before pagination. The daily view reverses its daily display and raw experiences without changing the agent-facing response order. Frequent actions use labeled, tooltip-enabled Lucide icons in compact record headers and toolbars. Zustand with Immer owns the active detail, source records keyed by Turn ID, edit drafts and explicit async reads/writes. Persist uses sessionStorage for unsubmitted drafts only; closing/reopening a record restores its draft, and confirmed data is fetched from the database. If browser storage fails, the storage adapter stops further persistence attempts in the current page and warns that edits held only in the current page may be lost on reload. Database reads/writes continue normally; a page reload may lose recent drafts or restore the last stored version. Refresh updates lists without remounting them. Task offers a reference-only mode for oversized expanded reads; it preserves the draft and allows individual source reads without treating unloaded TSPs as absent. Task and TSP reuse the same TSP edit panel; inside a Task it opens inline, allowing TSP correction while preserving the Task draft. The modal backdrop is inert; outside clicks and Escape never dismiss it, and the explicit Lucide X close is disabled only while a request is pending; unsubmitted drafts survive closing/reopening in the same tab. TSP correction uses the existing /tsp/write operation and preserves its identity and server creation time; an explicit historical override can be edited or cleared. The debug component owns xterm and polling, cleaning up on route exit. It reads Cordis' native logger buffer through the authenticated /logs endpoint and formats native messages with Logger.format in the browser. The Docker console exporter also uses Logger.format with readable UTC times and hides opaque IDs; the authenticated wire protocol preserves native messages and correlation fields. Domain and framework lifecycle logs share one stream. pnpm test compiles Node TypeScript and executes only pure unit tests from tests/unit; it does not start the service, connect to SurrealDB, call the HTTP API or touch the live release directory. Optional component/runtime checks are separate under pnpm test:integration. Build and test commands write only checkout-local dist and never publish to the sibling release directory; keep live mounts outside the checkout. Explicit ops/publish.sh (stopped release only) or ops/reload.sh (checked live update) updates that directory. Client publication switches one complete graph and HTML snapshot after immutable assets are available. The Host build first emits Node JavaScript with tsc; Node executes those emitted files, not raw TypeScript importing Cordis const enums. Test sources are compiled into checkout-local dist/node output but are not executed by the Host build. Local visual acceptance is separate from CI.

## Verification

`pnpm check` is the safe routine command: TypeScript checking plus `pnpm test`. The test command compiles Node sources to checkout-local `dist/node` and runs only pure unit tests under `tests/unit`; it does not start a service, access a database, make network requests or write to the live release directory. `pnpm test:integration` is an opt-in component/runtime suite using temporary directories and in-process Hono/Cordis composition; it is not the business acceptance suite and is not part of routine CI.

Real SurrealDB and HTTP acceptance uses `pnpm acceptance:short` followed by `pnpm acceptance:api` inside a fresh isolated Compose project selected by `docker compose --env-file .env.test` (copy `compose.test.env.example` and generate independent credentials). Production and test use the same Compose file, image build and application logic; the environment selects project, ports and credentials, and Compose supplies a separate volume. Both acceptance programs write synthetic records and require `MEMORY_ENV=test` plus the explicit `--disposable` argument. The environment marker is checked only by the acceptance CLI. The Recent notes acceptance also refuses nonempty TSP, Task or Diary tables. Never run acceptance commands against production or after importing real notes. Production verification uses authenticated read-only health and known-record reads. Verify migration, restart, offline failure and backup/restore on the target host before cutover. Passing unit tests does not establish database or business acceptance.

## Board and independent Console

The Console shows todo, doing and maintenance across all dates by default. Open the unscheduled pool to find tasks and requirements. Drag a pool card onto any lane or use its button to enter todo. Move active cards between lanes by the drag handle or status menu. The menu also returns work to the pool or marks it done. Completed records retain their links and leave the active view. A shared item has one status across projects.

Board owns one optional status on Task and Requirement. POST /notebook/board accepts projectId, status (array of todo, doing, done, maintenance), and paired inclusive local dates from/to. Defaults to seven local dates, including today. Status alone includes inactive work. Dates plus status select active matches. Progress follows Task membership. Requirements use their linked tasks in status queries. The server groups the entire selection before returning all matching projects and work. HTTP clients can send {"pool":true} alone to list all tasks and requirements with missing or cleared status. The MCP query inputs are unchanged. An untitled task without a summary can supply sourcePreview from its first pending TSP outside date queries. Activity still includes work on tasks without a status. Previews stop at 320 characters. currentSummary is present-day context, latest is confined to the selected dates. POST /notebook/board/status takes kind, id and status (null clears). Console uses /memory instead of /notebook.

The combined service remains the default. For a headless runtime build with pnpm build:host, provide the normal Host configuration and run MEMORY_HEADLESS=1 pnpm start. The authenticated admin API still listens. dist/admin can be absent. The standard combined Docker image still includes both builds. This release changes the startup graph and Compose configuration. Rebuild and restart instead of live reloading.

On a separate machine build with pnpm build:admin. Copy the resulting dist/admin directory to a Node 26 machine. No Host or npm install is needed to run that directory. Forward the remote loopback admin port through a trusted local tunnel, for example SSH local forwarding of 3183 to 127.0.0.1:3183. Keep the tunnel port equal to the Host admin port so the forwarded Host and Origin match. Only the browser-facing Console port may differ. Run this command from the copied directory.

```sh
ADMIN_UPSTREAM=http://127.0.0.1:3183 ADMIN_PORT=3184 node console.mjs
```

Use the Host launch URL privately with its origin changed to http://127.0.0.1:3184. Only connect to a trusted loopback tunnel. The Console checks its own origin and delegates authentication to the Host. Restarting the Console requires launching again.

After building both targets, run SURREAL_BIN=/absolute/path/to/surreal pnpm test:board with SurrealDB 4.0.2. The suite starts a disposable in-memory database and private loopback listeners. It never connects to the configured production database.
