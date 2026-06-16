import { logRun, tailRuns, summarizeRuns, readRuns } from "../lib/run-log";

const USAGE = `usage: zuun run-log {add|list|summary}
  add        read a JSON RunReceipt from stdin, validate, and append it
  list [N]   print the most recent N receipts (default 10)
  summary    pass/fail/unknown counts and trusted pass-rate
`;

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
  return 0;
}
