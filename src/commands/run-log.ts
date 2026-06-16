import { spawnSync } from "child_process";
import * as os from "os";
import { logRun, tailRuns, summarizeRuns, readRuns, readinessHint } from "../lib/run-log";

const USAGE = `usage: zuun run-log {add|record|list|summary}
  add        read a JSON RunReceipt from stdin, validate, and append it
  record     run a command and log a TRUSTED receipt from its exit code
  list [N]   print the most recent N receipts (default 10)
  summary    pass/fail/unknown counts and trusted pass-rate
`;

const RECORD_USAGE =
  `usage: zuun run-log record --task "<intent>" [--source <agent>] [--name <check>] ` +
  `[--by harness|ci] [--shell] -- <command> [args...]\n`;

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8").trim();
}

export async function runLog(args: string[]): Promise<number> {
  const [sub, ...rest] = args;
  switch (sub) {
    case "add":
      return addRun();
    case "list":
    case "tail":
      return listRuns(rest);
    case "record":
      return recordRun(rest);
    case "summary":
      return summaryRuns();
    default:
      process.stderr.write(USAGE);
      return 1;
  }
}

async function addRun(): Promise<number> {
  const raw = await readStdin();
  if (raw.length === 0) {
    process.stderr.write("run-log add: no JSON receipt on stdin\n");
    return 1;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    process.stderr.write("run-log add: stdin is not valid JSON\n");
    return 1;
  }
  try {
    const receipt = logRun(parsed);
    process.stdout.write(`${receipt.id}\n`);
    return 0;
  } catch (err) {
    process.stderr.write(`run-log add: ${(err as Error).message}\n`);
    return 1;
  }
}

function listRuns(args: string[]): number {
  const n = args[0] ? Math.max(1, Number.parseInt(args[0], 10) || 10) : 10;
  const runs = tailRuns(n);
  if (runs.length === 0) {
    process.stdout.write("(no runs)\n");
    return 0;
  }
  for (const r of runs) {
    const v = r.verification;
    process.stdout.write(
      `${r.id} · ${v.verdict}(${v.by}) · ${r.outcome.status} · ${r.source.agent}\n  ${r.task.intent}\n`,
    );
  }
  return 0;
}

function summaryRuns(): number {
  const s = summarizeRuns(readRuns());
  const rate = s.passRate === null ? "n/a" : `${Math.round(s.passRate * 100)}%`;
  process.stdout.write(
    `runs: ${s.total} · pass ${s.pass} · fail ${s.fail} · unknown ${s.unknown} · trusted pass-rate ${rate}\n`,
  );
  const hint = readinessHint(s);
  if (hint) process.stdout.write(`${hint}\n`);
  return 0;
}

interface RecordOpts {
  task?: string;
  source: string;
  name: string;
  by: string;
  shell: boolean;
  command: string[];
}

function parseRecordArgs(argv: string[]): RecordOpts {
  const opts: RecordOpts = { source: "unknown", name: "verify", by: "harness", shell: false, command: [] };
  // A flag's value must exist and not be the `--` delimiter or another flag.
  const value = (i: number, flag: string): string => {
    const v = argv[i];
    if (v === undefined || v === "--" || v.startsWith("--")) {
      throw new Error(`${flag} requires a value`);
    }
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      opts.command = argv.slice(i + 1);
      break;
    } else if (a === "--task") opts.task = value(++i, a);
    else if (a === "--source") opts.source = value(++i, a);
    else if (a === "--name") opts.name = value(++i, a);
    else if (a === "--by") opts.by = value(++i, a);
    else if (a === "--shell") opts.shell = true;
    else throw new Error(`unknown flag: ${a}`);
  }
  return opts;
}

// `record` runs a real command and logs a TRUSTED receipt from its exit code —
// the effortless path to trusted verdicts (vs. discounted agent self-reports).
async function recordRun(argv: string[]): Promise<number> {
  let opts: RecordOpts;
  try {
    opts = parseRecordArgs(argv);
  } catch (err) {
    process.stderr.write(`run-log record: ${(err as Error).message}\n${RECORD_USAGE}`);
    return 1;
  }
  if (!opts.task) {
    process.stderr.write(`run-log record: --task is required\n${RECORD_USAGE}`);
    return 1;
  }
  if (opts.command.length === 0) {
    process.stderr.write(`run-log record: a command is required after --\n${RECORD_USAGE}`);
    return 1;
  }
  if (opts.by !== "harness" && opts.by !== "ci") {
    // record observes a real command, so the verdict is machine-verified;
    // agent-report/manual/unknown would be dishonest here.
    process.stderr.write("run-log record: --by must be harness or ci (record observes a real command)\n");
    return 1;
  }

  const [cmd, ...cmdArgs] = opts.command;
  const commandStr = opts.command.join(" ");
  const started = Date.now();
  const res = spawnSync(cmd!, cmdArgs, { stdio: "inherit", shell: opts.shell, windowsHide: true });
  const durationMs = Date.now() - started;

  let verdict: "pass" | "fail";
  let code: number;
  let summary: string;
  let outcomeStatus: "completed" | "blocked";
  if (res.error) {
    verdict = "fail";
    code = 127;
    summary = `spawn failed: ${(res.error as NodeJS.ErrnoException).code ?? "error"}`;
    outcomeStatus = "blocked";
  } else if (res.signal) {
    verdict = "fail";
    const signum = os.constants.signals[res.signal] as number | undefined;
    code = signum ? 128 + signum : 1; // shell convention: 128 + signal number
    summary = `signal ${res.signal}`;
    outcomeStatus = "completed";
  } else {
    code = res.status ?? 0;
    verdict = code === 0 ? "pass" : "fail";
    summary = `exit ${code}`;
    outcomeStatus = "completed";
  }

  const receipt = {
    task: { intent: opts.task },
    source: { agent: opts.source },
    verification: {
      verdict,
      by: opts.by,
      summary,
      checks: [{ name: opts.name, status: verdict, command: commandStr, durationMs }],
    },
    outcome: {
      status: outcomeStatus,
      summary: verdict === "pass" ? "verification passed" : `verification failed (${summary})`,
    },
  };

  try {
    const logged = logRun(receipt);
    process.stderr.write(`zuun run id: ${logged.id}\n`);
  } catch (err) {
    // Don't mask the wrapped command's result; the receipt write is best-effort.
    process.stderr.write(`run-log record: failed to log receipt: ${(err as Error).message}\n`);
  }
  return code;
}
