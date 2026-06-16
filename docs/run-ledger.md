# Run-ledger

An append-only ledger of important agent **runs** and their **verification outcome** — the "outcome signal." It lives at `~/.zuun/runs.jsonl`, alongside `entries/` and `log.jsonl`, and is distinct from both:

- **entries** = durable curated claims (what we believe).
- **log.jsonl** = operational telemetry (what happened internally).
- **runs.jsonl** = receipts (did a run actually work, and who says so).

It exists to *later* feed memory promotion (which lessons become durable entries) and self-improvement measurement. This is the storage + capture + summary primitive only — **promotion is future work**.

## Capture (CLI, not an MCP tool)

By charter, this is **not** an agent-callable tool. A harness / CI / post-run wrapper pipes a JSON receipt to the CLI at the end of a verified task:

```bash
<receipt-json> | zuun run-log add        # prints the RUN-id
zuun run-log list [N]                    # most recent N (default 10)
zuun run-log summary                     # pass/fail/unknown + trusted pass-rate
```

`zuun doctor` also surfaces a one-line run summary + a recent-failure hint.

## The trust rule (anti-optimism)

Only `verification.by` of `harness`, `ci`, or `manual` counts as real signal. `agent-report` (and `unknown`) verdicts are **discounted to `unknown`** in pass-rate math — a self-reporting agent cannot inflate the pass-rate. Have the test runner / CI / a human set the verdict.

## Receipt schema

`id`/`at`/`schemaVersion` are generated if omitted. Re-`add`ing the same `id` is a no-op when the **validated** content matches, and errors on a genuine conflict; unknown fields are ignored (not stored), which keeps receipts on-schema. Keep receipts small — **no transcripts or prompts**.

```jsonc
{
  "schemaVersion": 1,
  "id": "RUN-260616-1A2B",            // auto if omitted; RUN-YYMMDD-XXXX
  "at": "2026-06-16T20:00:00.000Z",   // auto if omitted
  "task":   { "intent": "fix token refresh", "requestId": "optional" },
  "source": { "agent": "hermes", "runtime": "?", "sessionId": "?", "harness": "?", "version": "?" },
  "verification": {
    "verdict": "pass",                 // pass | fail | unknown
    "by": "harness",                   // harness | ci | manual | agent-report | unknown
    "verifiedAt": "optional",
    "summary": "optional",
    "checks": [{ "name": "vitest", "status": "pass", "command": "npm test", "durationMs": 1200 }]
  },
  "outcome": { "status": "completed", "summary": "token refresh fixed" }, // completed|partial|blocked|abandoned
  "toolsUsed": [{ "name": "edit", "kind": "edit", "count": 3 }],          // optional
  "links": {                                                              // optional
    "entryIds": ["ENT-260616-AB12"],
    "commit": { "sha": "abc123", "branch": "main", "dirty": false },
    "pr": { "number": 42, "url": "https://github.com/owner/repo/pull/42" }
  },
  "project": "optional",
  "tags": ["optional"]
}
```

## Deferred
Memory promotion (receipts → entries), self-improvement A/B, outcome-weighted retrieval, and any MCP exposure are intentionally out of scope for this primitive.
