# Using Zuun with Hermes

Zuun's MCP server is runtime-agnostic, so [Hermes](https://hermes-agent.nousresearch.com) — or any MCP client — can use the same `remember` / `context_for` tools and the same local `~/.zuun` store as the Claude Code plugin. Entries created from Hermes are attributed `source: hermes` (set via `ZUUN_MCP_SOURCE`), so you can later tell which runtime captured what.

> Like the Codex integration, this is **MCP wiring + a source tag** — there is no Hermes-specific plugin. Claude Code's automatic SessionStart injection and the `/zuun:reflect` slash command don't exist in Hermes; you reproduce that loop with an explicit recall/reflect nudge (step 2).

## Prerequisites

- Node 20.x or 22.x
- Hermes with MCP support
- *(optional)* [Ollama](https://ollama.com/) with `nomic-embed-text` for semantic search — pure FTS works without it

## 1. Register the MCP server

Add Zuun as an MCP server and tag its source as `hermes`:

- **command:** `npx`
- **args:** `-y @gorajing/zuun@latest mcp`
- **env:** `ZUUN_MCP_SOURCE=hermes`

> **Note:** `@gorajing/zuun@latest` resolves to the published npm package, which only includes `hermes` once a release containing this change ships. Until then, use the local-checkout method below.

Register it through Hermes's MCP configuration (run `hermes mcp --help` or see the Hermes MCP docs for the exact add command / config-file location). Conceptually:

```json
{
  "mcpServers": {
    "zuun": {
      "command": "npx",
      "args": ["-y", "@gorajing/zuun@latest", "mcp"],
      "env": { "ZUUN_MCP_SOURCE": "hermes" }
    }
  }
}
```

Once connected, Hermes exposes the `remember` and `context_for` tools. The store (`~/.zuun/`) auto-creates on first write and is shared with the Claude Code plugin and the CLI.

### Testing against a local checkout (before an npm release)

`npx …@latest` only sees changes after they're published to npm. To try unreleased changes, point Hermes at a local clone instead:

- **command:** `node`
- **args:** `<path-to-clone>/bin/zuun.js mcp`  *(run `npm install` in the clone first)*
- **env:** `ZUUN_MCP_SOURCE=hermes`

## 2. Reproduce the recall loop (Hermes has no auto-injection)

Claude Code auto-injects relevant memories at session start via a hook. Hermes has no equivalent, so nudge the agent explicitly — add this to your project's `AGENTS.md` (or a Hermes skill):

```md
## Memory (zuun)
- At the **start** of a task, call the `context_for` tool with a short description of what you're about to do, and use any returned entries.
- At a natural breakpoint or session **end**, call `remember` for the 2–5 highest-signal durable items (decisions, patterns, commitments) — one self-contained claim per call. Skip transient state and anything already captured in the code.
```

This gives you pull-based recall + reflection — the same loop as the Claude Code plugin, driven by instruction instead of a hook.

## 3. Verify attribution

After Hermes saves something, the newest entry should carry the Hermes source:

```bash
entry="$(ls -t ~/.zuun/entries/ENT-*.md | head -n 1)"
grep '^source:' "$entry"   # → source: hermes
```

## Notes

- **Project scoping** — `context_for` and storage scope entries by the MCP server's working directory (git root, else cwd). Run Hermes from the project you want memories scoped to, or pass `project` explicitly to `remember`.
- **Editing / curation** — markdown in `~/.zuun/entries` is the source of truth; the SQLite index is derived. Edit by hand (or point an Obsidian vault at `~/.zuun/entries`), then run `zuun reindex` to rebuild the index.
- **Semantic search** — install Ollama + `nomic-embed-text` and run `zuun embed`; otherwise search is FTS-only.
