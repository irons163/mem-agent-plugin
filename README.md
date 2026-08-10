# Mem Agent Plugin

Portable, local-first long-term memory for AI coding agents. One MCP interface works across projects and clients, with SQLite as the zero-service default and optional Hindsight or Graphiti backends.

```text
Agent Plugin
    │
    ▼
MCP Server
    │
Memory Interface
    │
    ├── SQLite     default, complete, local
    ├── Hindsight  optional, complete adapter
    └── Graphiti   optional MCP preview (remember + recall)
```

The package contains both the vendor-neutral [Agent Plugins 1.0](https://agent-plugins.org/) layout (`plugin.json`, `mcp.json`) and Codex-native companions (`.codex-plugin/plugin.json`, `.mcp.json`). Both launch the same bundled stdio server.

## What v0.1 provides

- `memory_remember` — create or update durable project/global context.
- `memory_recall` — ranked search across the current project plus explicitly global memories.
- `memory_get` and `memory_list` — exact lookup and maintenance.
- `memory_forget` — confirmed permanent deletion.
- `memory_status` — backend health, capabilities, consistency, and sanitized location details.
- Project isolation by a stable project identifier supplied by the agent.
- SQLite FTS5 lexical search with no API key, embeddings, or external service.
- A bundled Agent Skill that recalls selectively and refuses to store secrets.

Memories are a recall aid, not an authority. Keep mandatory rules in `AGENTS.md` or checked-in documentation and verify consequential memory against the current repository.

## Requirements and build

- Node.js 22.5 or newer (`node:sqlite` is used by the default backend).

```bash
npm install
npm run check
```

`npm run check` runs strict TypeScript checks, SQLite/MCP/adapter contract tests, creates the single-file server bundle, performs a real stdio MCP handshake, and validates the portable Agent Plugins manifests.

## Data location

SQLite uses one per-user database so Cursor and Codex can share it:

| Platform | Default |
| --- | --- |
| macOS | `~/Library/Application Support/mem-agent-plugin/memory.db` |
| Linux | `${XDG_DATA_HOME:-~/.local/share}/mem-agent-plugin/memory.db` |
| Windows | `%LOCALAPPDATA%\mem-agent-plugin\memory.db` |

Set `MEM_AGENT_DATA_DIR` to use another shared directory, or `MEM_AGENT_SQLITE_PATH` for an exact database file. The database, WAL files, `.env`, and credentials are gitignored.

## Use with Cursor

Cursor can load the root Agent Plugin directly. For local development, copy the built directory to Cursor's local plugin directory and reload Cursor:

```bash
npm run build
mkdir -p ~/.cursor/plugins/local
cp -R /absolute/path/to/mem-agent-plugin ~/.cursor/plugins/local/mem-agent-plugin
```

Alternatively, register only the MCP server in project `.cursor/mcp.json` or global `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "memory": {
      "command": "node",
      "args": ["/absolute/path/to/mem-agent-plugin/dist/server.js"],
      "env": {
        "MEM_AGENT_DATA_DIR": "${userHome}/.local/share/mem-agent-plugin"
      }
    }
  }
}
```

Use a platform-appropriate shared path on macOS or Windows. Do not install both the plugin and the native MCP entry at once, or Cursor may show the server twice.

## Use with Codex

The Codex-native manifest is under `.codex-plugin/`. Add the plugin through a local marketplace, build it first, then start a new Codex task after installing or updating it so the MCP tools and skill are reloaded. The included `.mcp.json` launches `dist/server.js` from the plugin root.

The portable Agent Plugin and Codex-native manifest are intentionally separate: `mcp.json` uses Agent Plugins placeholders such as `${PLUGIN_ROOT}`, while `.mcp.json` follows Codex's native loader shape.

## Backends

Choose a backend with `MEM_AGENT_BACKEND=sqlite|hindsight|graphiti`.

### SQLite (default)

No configuration is required. Writes are immediate. The adapter implements remember, recall, get, list, update-by-id, and forget.

### Hindsight (optional)

```bash
export MEM_AGENT_BACKEND=hindsight
export HINDSIGHT_API_URL=http://localhost:8888
export HINDSIGHT_BANK_ID=mem-agent
# Cloud only; do not commit this value:
export HINDSIGHT_API_KEY=hsk_...
```

The adapter uses the official TypeScript client, synchronous retain, caller-generated `document_id` values for idempotent upsert/delete, and strict scope tags. It recalls raw `world` and `experience` facts; Hindsight-specific reflect, observations, mental models, and async ingestion are deliberately outside v0.1.

Hindsight sends retained content to its configured extraction/embedding stack. Review that deployment's data boundary and cost before selecting it.

### Graphiti MCP preview (optional)

Run Graphiti's official MCP server, then configure:

```bash
export MEM_AGENT_BACKEND=graphiti
export GRAPHITI_URL=http://127.0.0.1:8000/mcp/
export GRAPHITI_GROUP_PREFIX=mem-agent
```

The adapter accepts only HTTPS endpoints, except loopback HTTP. It maps global/project scope to separate Graphiti `group_id` values and exposes remember plus fact recall.

Graphiti's current MCP `add_memory` queues background work and does not return the new episode UUID. Therefore this adapter honestly returns `writeState: "accepted"` with no canonical memory record, and get/list/update/forget return `NOT_SUPPORTED`. Do not expose an unauthenticated Graphiti endpoint to a network; keep it on loopback or put it behind a security boundary you control.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `MEM_AGENT_BACKEND` | `sqlite` (default), `hindsight`, or `graphiti` |
| `MEM_AGENT_DATA_DIR` | Shared SQLite data directory |
| `MEM_AGENT_SQLITE_PATH` | Exact SQLite file path |
| `HINDSIGHT_API_URL` | Hindsight URL; defaults to `http://localhost:8888` when selected |
| `HINDSIGHT_API_KEY` | Optional Bearer API key; required for Hindsight Cloud |
| `HINDSIGHT_BANK_ID` | Bank name; defaults to `mem-agent` |
| `GRAPHITI_URL` | Required Graphiti Streamable HTTP MCP endpoint |
| `GRAPHITI_GROUP_PREFIX` | Group namespace prefix; defaults to `mem-agent` |

## Privacy and safety

- Never store passwords, tokens, private keys, `.env` contents, or raw secret-bearing logs.
- Global memories are opt-in; default project recall never scans unrelated projects.
- A project identifier may reveal a repository URL/path to an external backend. Use a non-sensitive stable alias if necessary.
- `memory_forget` requires `confirm: true`, but backend deletion semantics differ. Hindsight deletes a document and its extracted facts; Graphiti preview does not expose deletion.
- Hindsight and Graphiti may invoke external LLM/embedding providers configured in those services. This plugin never borrows a host client's API key.

## Specification sources

- [Agent Plugins 1.0 specification](https://agent-plugins.org/specification)
- [Official OpenAI plugin guidance](https://learn.chatgpt.com/docs/build-plugins)
- [Cursor plugins](https://cursor.com/docs/plugins) and [Cursor MCP](https://cursor.com/docs/mcp)
- [Hindsight TypeScript client](https://hindsight.vectorize.io/sdks/nodejs)
- [Graphiti MCP server](https://github.com/getzep/graphiti/blob/main/mcp_server/README.md)

## License

MIT
