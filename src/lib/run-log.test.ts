import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  logRun,
  readRuns,
  tailRuns,
  summarizeRuns,
  newRunId,
  readinessHint,
  RUN_ID_REGEX,
  type RunReceipt,
} from "./run-log";

function baseReceipt(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    task: { intent: "do the thing" },
    source: { agent: "hermes" },
    verification: { verdict: "pass", by: "harness" },
    outcome: { status: "completed", summary: "done" },
    ...over,
  };
}

describe("run-log", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "zuun-runlog-"));
    process.env.ZUUN_HOME = tmp;
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
    delete process.env.ZUUN_HOME;
  });

  it("generates id/at and appends a receipt", () => {
    const r = logRun(baseReceipt());
    expect(r.id).toMatch(RUN_ID_REGEX);
    expect(typeof r.at).toBe("string");
    const all = readRuns();
    expect(all.length).toBe(1);
    expect(all[0]!.id).toBe(r.id);
  });

  it("newRunId matches the documented shape", () => {
    expect(RUN_ID_REGEX.test(newRunId(new Date("2026-06-16T00:00:00.000Z")))).toBe(true);
  });

  it("rejects a receipt missing required fields", () => {
    expect(() => logRun({ task: { intent: "x" } })).toThrow();
    expect(() => logRun({ ...baseReceipt(), verification: { verdict: "pass" } })).toThrow();
  });

  it("rejects a non-object", () => {
    expect(() => logRun("nope")).toThrow();
    expect(() => logRun([baseReceipt()])).toThrow();
  });

  it("is idempotent for the same id + identical content, errors on conflict", () => {
    const first = logRun(baseReceipt());
    // Re-log with the same id and identical content: no-op, no second line.
    const again = logRun({ ...baseReceipt(), id: first.id, at: first.at });
    expect(again.id).toBe(first.id);
    expect(readRuns().length).toBe(1);
    // Same id, different content: error.
    expect(() =>
      logRun({ ...baseReceipt({ outcome: { status: "blocked", summary: "changed" } }), id: first.id, at: first.at }),
    ).toThrow(/different content/);
  });

  it("tailRuns returns the last N", () => {
    for (let i = 0; i < 5; i++) logRun(baseReceipt({ task: { intent: `task ${i}` } }));
    const last2 = tailRuns(2);
    expect(last2.length).toBe(2);
    expect(last2[1]!.task.intent).toBe("task 4");
  });

  it("readRuns skips malformed lines without throwing", () => {
    logRun(baseReceipt());
    fs.appendFileSync(path.join(tmp, "runs.jsonl"), "{not json\n");
    fs.appendFileSync(path.join(tmp, "runs.jsonl"), JSON.stringify({ bogus: true }) + "\n");
    logRun(baseReceipt({ task: { intent: "second" } }));
    const all = readRuns();
    expect(all.length).toBe(2); // two valid, malformed + invalid skipped
  });

  it("summary counts trusted verdicts and discounts agent-report to unknown", () => {
    logRun(baseReceipt({ verification: { verdict: "pass", by: "harness" } }));
    logRun(baseReceipt({ verification: { verdict: "fail", by: "ci" } }));
    logRun(baseReceipt({ verification: { verdict: "pass", by: "manual" } }));
    // agent-report "pass" must NOT count as a pass.
    logRun(baseReceipt({ verification: { verdict: "pass", by: "agent-report" } }));
    // unknown source also discounted.
    logRun(baseReceipt({ verification: { verdict: "fail", by: "unknown" } }));

    const s = summarizeRuns(readRuns());
    expect(s.total).toBe(5);
    expect(s.pass).toBe(2); // harness + manual
    expect(s.fail).toBe(1); // ci
    expect(s.unknown).toBe(2); // agent-report + unknown
    expect(s.passRate).toBeCloseTo(2 / 3, 5); // 2 pass / (2 pass + 1 fail)
  });

  it("summary passRate is null when nothing is graded", () => {
    logRun(baseReceipt({ verification: { verdict: "pass", by: "agent-report" } }));
    expect(summarizeRuns(readRuns()).passRate).toBeNull();
  });

  it("readinessHint nags below the threshold with the trusted-graded count", () => {
    logRun(baseReceipt({ verification: { verdict: "pass", by: "harness" } }));
    const hint = readinessHint(summarizeRuns(readRuns()));
    expect(hint).toMatch(/Phase-1/);
    expect(hint).toMatch(/^1 trusted/);
  });

  it("readinessHint clears once the threshold is met (env-configurable)", () => {
    process.env.ZUUN_RUN_TRUSTED_READY_THRESHOLD = "1";
    try {
      logRun(baseReceipt({ verification: { verdict: "pass", by: "harness" } }));
      expect(readinessHint(summarizeRuns(readRuns()))).toBeNull();
    } finally {
      delete process.env.ZUUN_RUN_TRUSTED_READY_THRESHOLD;
    }
  });
});
