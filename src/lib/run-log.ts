import * as fs from "fs";
import * as crypto from "crypto";
import { z } from "zod";
import { runsPath, storeRoot } from "./paths";
import { appendLog } from "./log";

/**
 * A RunReceipt is an append-only record of an important agent run. It is the
 * "outcome signal" — the durable, verifiable result of a run — that later feeds
 * memory promotion and self-improvement measurement.
 *
 * Distinct from an Entry (a durable curated claim) and from log.jsonl
 * (operational telemetry). Receipts are domain data: typed, validated, queryable.
 *
 * Keep receipts SMALL — task summaries and links, never transcripts or prompts.
 */

// ID format: RUN-YYMMDD-XXXX where XXXX is 4 hex chars. Mirrors ENTRY_ID_REGEX.
export const RUN_ID_REGEX = /^RUN-\d{6}-[A-F0-9]{4}$/;

/** Who/what produced the run. Distinct from EntrySource (no git/import; adds ci). */
export const RunAgent = z.enum([
  "claude-code",
  "codex",
  "cursor",
  "hermes",
  "manual",
  "ci",
  "unknown",
]);

/** Top-level verdict, kept for cheap summaries. */
export const Verdict = z.enum(["pass", "fail", "unknown"]);

/**
 * Who established the verdict. Only harness/ci/manual are TRUSTED signal —
 * agent-report (and unknown) are discounted to "unknown" in pass-rate math so
 * the ledger never becomes optimism storage.
 */
export const VerifiedBy = z.enum(["harness", "ci", "manual", "agent-report", "unknown"]);
const TRUSTED_BY: ReadonlySet<string> = new Set(["harness", "ci", "manual"]);

const CheckStatus = z.enum(["pass", "fail", "unknown", "skipped"]);
const OutcomeStatus = z.enum(["completed", "partial", "blocked", "abandoned"]);

export const RunReceiptSchema = z.object({
  // --- required ---
  schemaVersion: z.literal(1).default(1),
  id: z.string().regex(RUN_ID_REGEX),
  at: z.string().datetime(),
  task: z.object({
    intent: z.string().min(1),
    requestId: z.string().optional(),
  }),
  source: z.object({
    agent: RunAgent,
    runtime: z.string().optional(),
    version: z.string().optional(),
    sessionId: z.string().optional(),
    harness: z.string().optional(),
  }),
  verification: z.object({
    verdict: Verdict,
    by: VerifiedBy,
    verifiedAt: z.string().datetime().optional(),
    summary: z.string().optional(),
    checks: z
      .array(
        z.object({
          name: z.string(),
          status: CheckStatus,
          command: z.string().optional(),
          summary: z.string().optional(),
          durationMs: z.number().optional(),
        }),
      )
      .optional(),
  }),
  outcome: z.object({
    status: OutcomeStatus,
    summary: z.string().min(1),
  }),

  // --- optional ---
  toolsUsed: z
    .array(
      z.object({
        name: z.string(),
        kind: z.enum(["shell", "mcp", "edit", "test", "web", "other"]).optional(),
        count: z.number().optional(),
      }),
    )
    .optional(),
  links: z
    .object({
      entryIds: z.array(z.string()).optional(),
      commit: z
        .object({ sha: z.string(), branch: z.string().optional(), dirty: z.boolean().optional() })
        .optional(),
      pr: z.object({ number: z.number().optional(), url: z.string() }).optional(),
      artifacts: z.array(z.string()).optional(),
    })
    .optional(),
  project: z.string().optional(),
  tags: z.array(z.string()).default([]),
});

export type RunReceipt = z.infer<typeof RunReceiptSchema>;

export interface RunSummary {
  total: number;
  pass: number;
  fail: number;
  unknown: number;
  /** pass / (pass + fail) over TRUSTED verdicts only; null when nothing graded. */
  passRate: number | null;
}

export function newRunId(at: Date = new Date()): string {
  const yy = String(at.getUTCFullYear()).slice(-2);
  const mm = String(at.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(at.getUTCDate()).padStart(2, "0");
  const rand = crypto.randomBytes(8).toString("hex").slice(0, 4).toUpperCase();
  return `RUN-${yy}${mm}${dd}-${rand}`;
}

/** Stable, key-sorted serialization for idempotency comparison. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    const keys = Object.keys(v as Record<string, unknown>).sort();
    return `{${keys
      .map((k) => JSON.stringify(k) + ":" + stable((v as Record<string, unknown>)[k]))
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

/** Read all receipts, skipping malformed or schema-invalid lines (never throws). */
export function readRuns(): RunReceipt[] {
  const p = runsPath();
  if (!fs.existsSync(p)) return [];
  const raw = fs.readFileSync(p, "utf8");
  return raw
    .split("\n")
    .filter((l) => l.length > 0)
    .flatMap((l) => {
      try {
        return [RunReceiptSchema.parse(JSON.parse(l))];
      } catch {
        return [];
      }
    });
}

export function tailRuns(n: number): RunReceipt[] {
  return readRuns().slice(-n);
}

/**
 * Validate and append a run receipt to runs.jsonl. Generates `id`/`at`/
 * `schemaVersion` if absent. Idempotent over the VALIDATED receipt: re-logging
 * the same `id` whose normalized content matches is a no-op; a genuine conflict
 * (same `id`, different validated content) throws. Unknown input keys are not
 * part of the receipt — the schema strips them, so they neither affect identity
 * nor get stored (this keeps receipts on-schema; no arbitrary payloads).
 */
export function logRun(input: unknown): RunReceipt {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new Error("run receipt must be a JSON object");
  }
  const now = new Date();
  const draft: Record<string, unknown> = { ...(input as Record<string, unknown>) };
  if (draft.schemaVersion === undefined) draft.schemaVersion = 1;
  if (typeof draft.at !== "string") draft.at = now.toISOString();
  if (typeof draft.id !== "string") draft.id = newRunId(now);

  const receipt = RunReceiptSchema.parse(draft);

  // Dedup is over VALID receipts only. A corrupt line sharing this id is skipped
  // by readRuns and ignored everywhere downstream, so it can't shadow a real one.
  const existing = readRuns().find((r) => r.id === receipt.id);
  if (existing) {
    if (stable(existing) === stable(receipt)) return existing; // idempotent no-op
    throw new Error(`run ${receipt.id} already logged with different content`);
  }

  fs.mkdirSync(storeRoot(), { recursive: true });
  fs.appendFileSync(runsPath(), JSON.stringify(receipt) + "\n");
  // Operational breadcrumb for `doctor`; the receipt itself is the source of truth.
  appendLog("run.receipt", { id: receipt.id, verdict: receipt.verification.verdict });
  return receipt;
}

/**
 * Summarize verdicts. ANTI-OPTIMISM RULE: only harness/ci/manual verdicts are
 * trusted; agent-report (and unknown source) are counted as `unknown`, never as
 * pass/fail, so a self-reporting agent cannot inflate the pass-rate.
 */
export function summarizeRuns(receipts: RunReceipt[]): RunSummary {
  let pass = 0;
  let fail = 0;
  let unknown = 0;
  for (const r of receipts) {
    const trusted = TRUSTED_BY.has(r.verification.by);
    const effective = trusted ? r.verification.verdict : "unknown";
    if (effective === "pass") pass++;
    else if (effective === "fail") fail++;
    else unknown++;
  }
  const graded = pass + fail;
  return { total: receipts.length, pass, fail, unknown, passRate: graded > 0 ? pass / graded : null };
}

const DEFAULT_READY_THRESHOLD = 30;

/** Trusted graded runs needed before Phase-1 memory promotion is meaningful. */
export function readyThreshold(): number {
  const n = Number.parseInt(process.env.ZUUN_RUN_TRUSTED_READY_THRESHOLD ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_READY_THRESHOLD;
}

/**
 * One-line readiness hint for the memory-promotion gate, or null once enough
 * TRUSTED graded runs (pass + fail; see summarizeRuns) have accumulated.
 */
export function readinessHint(s: RunSummary): string | null {
  const graded = s.pass + s.fail;
  const threshold = readyThreshold();
  if (graded >= threshold) return null;
  return `${graded} trusted graded run(s) — Phase-1 promotion becomes meaningful at ~${threshold}.`;
}
