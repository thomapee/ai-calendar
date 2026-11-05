import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "../db/client";
import {
  extractCapture,
  type CaptureCall,
  type CaptureContext,
  type CaptureInput,
  type CaptureResult,
} from "./capture";
import { callJson, hasApiKey } from "./deepseek";
import {
  scoreRun,
  scoreSessions,
  type EvalResult,
  type ExpectedEntry,
  type Score,
} from "./eval-score";

// Live parity eval: runs the app's own extractCapture over the labelled inputs.
// RUNS=3 pnpm eval capture   (EVAL_HOLDOUT=1 adds eval/capture/holdout)

const ROOT = path.resolve(import.meta.dirname, "../../..");
const RUNS = Math.max(1, Number(process.env.RUNS ?? 3) || 3);
const CONCURRENCY = 4;

type ContextFile = {
  today: string;
  timezone: string;
  semesterStart: string | null;
  courses: string[];
  sessions: Array<{ weekday: number; start: string; course: string }>;
};

function toContext(file: ContextFile, withCourses: boolean): CaptureContext {
  let n = 0;
  return {
    today: file.today,
    tz: file.timezone,
    semesterStart: file.semesterStart,
    courses: withCourses
      ? file.courses.map((name) => ({
          id: null,
          name,
          sessions: file.sessions
            .filter((s) => s.course === name)
            .map((s) => ({
              id: `s-${++n}`,
              weekday: s.weekday,
              startTime: s.start,
            })),
        }))
      : [],
  };
}

const readJson = <T>(file: string): T =>
  JSON.parse(readFileSync(file, "utf8")) as T;

function loadInputs(dir: string): Array<{ id: string; input: CaptureInput }> {
  return readdirSync(dir)
    .filter((f) => /\.(txt|png)$/.test(f))
    .sort()
    .map((f) => {
      const id = f.replace(/\.(txt|png)$/, "");
      const file = path.join(dir, f);
      return {
        id,
        input: f.endsWith(".txt")
          ? { text: readFileSync(file, "utf8") }
          : {
              image: {
                mediaType: "image/png" as const,
                base64: readFileSync(file).toString("base64"),
              },
            },
      };
    });
}

type Timed = EvalResult & { ms: number; image: boolean; error?: string };

/** EVAL_DUMP=<dir> keeps the raw cards of every call for inspecting misses. */
function dump(name: string, rs: Timed[]): void {
  const dir = process.env.EVAL_DUMP;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(rs, null, 1));
}

async function runSet(
  name: string,
  inputs: Array<{ id: string; input: CaptureInput }>,
  ctx: CaptureContext,
): Promise<Timed[]> {
  const db = openDb(":memory:");
  const call: CaptureCall = (o) => callJson({ db, kind: "capture", ...o });
  const jobs = inputs.flatMap((i) =>
    Array.from({ length: RUNS }, (_, run) => ({ ...i, run })),
  );
  const out: Timed[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < jobs.length) {
        const job = jobs[next++]!;
        const t0 = performance.now();
        const r = await extractCapture(job.input, ctx, call);
        out.push({
          id: job.id,
          run: job.run,
          result: r.ok ? r.data : (null as CaptureResult | null),
          ms: performance.now() - t0,
          image: "image" in job.input,
          error: r.ok ? undefined : `${r.code}: ${r.error}`,
        });
      }
    }),
  );
  out.sort((a, b) => a.id.localeCompare(b.id) || a.run - b.run);
  dump(name, out);
  return out;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const ratio = (r: { right: number; total: number }) =>
  `${pct(r.total ? r.right / r.total : 1)} (${r.right}/${r.total})`;

function quantile(xs: number[], q: number): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]!;
}
const secs = (ms: number) => `${(ms / 1000).toFixed(2)}s`;
const latency = (rs: Timed[]) =>
  `n=${rs.length} median ${secs(
    quantile(
      rs.map((r) => r.ms),
      0.5,
    ),
  )} p90 ${secs(
    quantile(
      rs.map((r) => r.ms),
      0.9,
    ),
  )}`;

function report(name: string, s: Score, rs: Timed[]): void {
  const lines = [
    `== ${name} (${RUNS} runs) ==`,
    `lenient: fields ${ratio(s.fields)} | cards no-edit ${ratio(s.cards)} | timetable ${ratio(s.sessions)}`,
    `strict:  fields ${ratio(s.fieldsStrict)} | cards no-edit ${ratio(s.cardsStrict)}`,
    "per field: " +
      Object.entries(s.perField)
        .map(([f, r]) => `${f} ${ratio(r)}`)
        .join(" | "),
    `marker recall ${pct(s.markerRecall)} | marker precision ${pct(s.markerPrecision)} | flagged ${pct(s.flaggedRate)} of items`,
    `leaks: chars [${s.leaks.chars.join("")}] words [${s.leaks.words.join(" ")}]`,
    `latency text: ${latency(rs.filter((r) => !r.image))} | images: ${latency(rs.filter((r) => r.image))}`,
    `failed calls: ${rs.filter((r) => r.error).length} ${[...new Set(rs.flatMap((r) => (r.error ? [r.error] : [])))].join("; ")}`,
    "per input misses:",
    ...Object.entries(s.perInput)
      .filter(([, v]) => v.some((x) => x.includes("[")))
      .map(([k, v]) => `  ${k}: ${v.join(" | ")}`),
  ];
  console.log(lines.join("\n"));
}

function loadSet(dir: string, fallbackCtx: string) {
  const ctxFile = existsSync(path.join(dir, "context.json"))
    ? path.join(dir, "context.json")
    : fallbackCtx;
  return {
    ctxFile: readJson<ContextFile>(ctxFile),
    expected: readJson<Record<string, ExpectedEntry>>(
      path.join(dir, "expected.json"),
    ),
    inputs: loadInputs(dir),
  };
}

describe("capture parity eval (live)", () => {
  it("has an API key", () => {
    expect(hasApiKey(), "DEEPSEEK_API_KEY is missing").toBe(true);
  });

  const sets: Array<[string, string]> = [
    ["synthetic", path.join(ROOT, "eval/capture")],
    ["real", path.join(ROOT, "eval/capture/real")],
  ];
  if (process.env.EVAL_HOLDOUT === "1") {
    sets.push(["holdout", path.join(ROOT, "eval/capture/holdout")]);
  }

  for (const [name, dir] of sets) {
    it(`scores ${name}`, async () => {
      const set = loadSet(dir, path.join(ROOT, "eval/capture/context.json"));
      const rs = await runSet(name, set.inputs, toContext(set.ctxFile, true));
      report(name, scoreRun(set.expected, rs), rs);
    });
  }

  it("scores the timetable with no courses entered (real-01)", async () => {
    const set = loadSet(
      path.join(ROOT, "eval/capture/real"),
      path.join(ROOT, "eval/capture/context.json"),
    );
    const inputs = set.inputs.filter((i) => i.id === "real-01");
    const rs = await runSet(
      "real01-no-courses",
      inputs,
      toContext(set.ctxFile, false),
    );
    const exp = set.expected["real-01"]!.sessions!;
    const wrong: Record<string, number> = {};
    let right = 0;
    let total = 0;
    const names = new Set<string>();
    for (const r of rs) {
      const sessions = r.result?.kind === "timetable" ? r.result.sessions : [];
      for (const s of sessions) if (s.courseName) names.add(s.courseName);
      const sc = scoreSessions(exp, sessions);
      right += sc.right;
      total += sc.total;
      for (const w of sc.wrong) wrong[w] = (wrong[w] ?? 0) + 1;
    }
    const n = rs.length * exp.length;
    const acc = (...keys: string[]) => {
      const miss = keys.reduce((a, k) => a + (wrong[k] ?? 0), 0);
      const missing = Math.floor((wrong["session-missing"] ?? 0) / 5);
      return `${((100 * (n - Math.min(n, miss + missing))) / n).toFixed(1)}%`;
    };
    console.log(
      [
        `== no-courses timetable real-01 (${rs.length} runs, ${exp.length} sessions each) ==`,
        `weekday ${acc("weekday")} | start ${acc("start")} | end ${acc("end")} | room ${acc("room")}`,
        `all fields incl. course ${ratio({ right, total })} (course is expected to differ when none are entered)`,
        `wrong tallies: ${JSON.stringify(wrong)}`,
        `course names returned: ${[...names].join(" | ")}`,
        `failed calls: ${rs.filter((r) => r.error).length}`,
      ].join("\n"),
    );
  });
});
