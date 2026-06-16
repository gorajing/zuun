# Changelog

All notable changes to this project are documented here.
This project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- **`hermes` as a first-class entry source.** Hermes speaks MCP, so `zuun mcp` exposes `remember` / `context_for` there natively. Set `ZUUN_MCP_SOURCE=hermes` when registering the server and Hermes-captured memories are attributed to `hermes` instead of falling back to `claude-code`. See [`docs/hermes.md`](docs/hermes.md).
- **Run-ledger (`zuun run-log`).** An append-only `runs.jsonl` of run receipts (task, source, verification verdict, outcome). `zuun run-log add|list|summary`, and `doctor` shows a one-line summary. Only `harness`/`ci`/`manual` verdicts count toward pass-rate — `agent-report` is discounted to `unknown`, so a self-reporting agent can't inflate it. Storage/capture/summary primitive only; memory promotion is future work. See [`docs/run-ledger.md`](docs/run-ledger.md).
- **`zuun run-log record`** — run a verification command and log a TRUSTED receipt from its real exit code (`by: harness`); prints the run-id to stderr and re-exits with the command's code (CI-transparent), so `agent-report` narration is no longer the easy path. Plus a Phase-1 readiness hint in `run-log summary` and `doctor` (trusted-graded-run threshold via `ZUUN_RUN_TRUSTED_READY_THRESHOLD`, default 30).

### Notes

- Additive, backward-compatible: `source` is enforced only in Zod (free-text at the DB), so no migration and `schema_version` stays `2`. Existing entries are unaffected.

## [0.1.3] — 2026-05-19

### Added

- **`codex` as a first-class entry source.** Codex (OpenAI CLI) speaks MCP, so `zuun mcp` exposes `remember` / `context_for` there natively. Set `ZUUN_MCP_SOURCE=codex` in the Codex `[mcp_servers.zuun]` config and Codex-captured memories are attributed to `codex` instead of silently falling back to `claude-code`.

### Notes

- Additive, backward-compatible: `source` is enforced only in Zod (free-text at the DB), so no migration and `schema_version` stays `2`. Existing entries are unaffected.

## [0.1.2] — 2026-05-18

### Added

- **Audit-derived lints**, surfaced by the 2026-05-14 corpus audit:
  - `zuun doctor` now reports audit cadence and exits nonzero when the corpus has 50+ entries since the last audit-tagged entry.
  - `capture` / `remember` route ENT-shaped tokens out of `tags` into `related` — entry IDs belong in `related`, not `tags`.
  - `capture` / `remember` flag short, untagged `decision` entries as likely accidental captures (soft warning; the entry is still saved).

### Changed

- `zuun doctor` now exits nonzero when an audit is overdue. Previously only disk/db drift failed the health check; an overdue audit is an enforced commitment, not an optional warning.

## [0.1.1]

- Published to npm; plugin installable from GitHub via the marketplace flow.

## [0.1.0]

- Initial marketplace launch.
