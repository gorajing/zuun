import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Readable } from "stream";
import { runLog } from "./run-log";
import { logRun, readRuns } from "../lib/run-log";

const RECEIPT = {
  task: { intent: "wire the run-ledger" },
  source: { agent: "hermes" },
  verification: { verdict: "pass", by: "harness" },
  outcome: { status: "completed", summary: "done" },
};

function withStdin(text: string): () => void {
  const orig = Object.getOwnPropertyDescriptor(process, "stdin");
  Object.defineProperty(process, "stdin", {
    value: Readable.from([Buffer.from(text, "utf8")]),
    configurable: true,
  });
  return () => {
    if (orig) Object.defineProperty(process, "stdin", orig);
  };
}

describe("run-log command", () => {
  let tmp: string;
  let out: string[];
  let outSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "zuun-runlog-cmd-"));
    process.env.ZUUN_HOME = tmp;
    out = [];
    outSpy = vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
      out.push(String(chunk));
      return true;
    });
  });

  afterEach(() => {
    outSpy.mockRestore();
    fs.rmSync(tmp, { recursive: true, force: true });
    delete process.env.ZUUN_HOME;
  });

  it("add reads a receipt from stdin and persists it", async () => {
    const restore = withStdin(JSON.stringify(RECEIPT));
    try {
      const code = await runLog(["add"]);
      expect(code).toBe(0);
    } finally {
      restore();
    }
    const all = readRuns();
    expect(all.length).toBe(1);
    expect(all[0]!.task.intent).toBe("wire the run-ledger");
    expect(out.join("")).toMatch(/^RUN-\d{6}-[A-F0-9]{4}\n$/);
  });

  it("add rejects invalid JSON with a nonzero code", async () => {
    const restore = withStdin("{not json");
    try {
      expect(await runLog(["add"])).toBe(1);
    } finally {
      restore();
    }
    expect(readRuns().length).toBe(0);
  });

  it("list prints recent receipts", async () => {
    logRun({ ...RECEIPT });
    const code = await runLog(["list"]);
    expect(code).toBe(0);
    expect(out.join("")).toMatch(/RUN-\d{6}-[A-F0-9]{4}/);
    expect(out.join("")).toContain("wire the run-ledger");
  });

  it("summary prints counts and trusted pass-rate", async () => {
    logRun({ ...RECEIPT, verification: { verdict: "pass", by: "harness" } });
    logRun({ ...RECEIPT, verification: { verdict: "pass", by: "agent-report" } });
    const code = await runLog(["summary"]);
    expect(code).toBe(0);
    const text = out.join("");
    expect(text).toContain("runs: 2");
    expect(text).toContain("pass 1"); // agent-report discounted
    expect(text).toContain("unknown 1");
  });

  it("unknown subcommand returns usage + nonzero", async () => {
    expect(await runLog(["bogus"])).toBe(1);
  });
});
