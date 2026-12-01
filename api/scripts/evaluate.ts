// Phase 5: run every sample in data/samples through the pipeline and compare with data/labels.csv.
// Confidentiality: prints and writes ONLY anonymised IDs (rec_01...), numbers and labels.
// File names, transcripts and quotes never leave runtime/ (git-ignored, local only).
// Refuses to run unless PERMISSION_CONFIRMED=1, which is set only after the organiser permits the services.
//
// Run inside the dev image:
//   docker run --rm --env-file .env -e PERMISSION_CONFIRMED=1 -v <repo>/data:/data:ro \
//     -v <repo>/runtime:/app/runtime -v <repo>/reports:/reports cq-api-dev npx tsx scripts/evaluate.ts
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadConfig } from "../src/config.js";
import { CannotAssess } from "../src/errors.js";
import { analyse, makeClient } from "../src/jobs/runner.js";
import { probe } from "../src/media/probe.js";
import { buildReport, type Evidence } from "../src/report/build.js";
import { LABELS, type Label } from "../src/schemas.js";

if (process.env.PERMISSION_CONFIRMED !== "1") {
  console.error("Refusing to run: set PERMISSION_CONFIRMED=1 only after the organiser has permitted the services in use.");
  process.exit(2);
}

const DATA = process.env.DATA_DIR ?? "/data";
const REPORTS = process.env.REPORTS_DIR ?? "/reports";
const cfg = loadConfig();
const CACHE = path.join(cfg.runtimeDir, "eval-cache");
const MEDIA = /\.(mp4|mkv|mov|webm|m4a|mp3|wav|ogg|avi)$/i;

async function fileHash(file: string) {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file)) h.update(chunk as Buffer);
  return h.digest("hex").slice(0, 24);
}

async function readLabels(): Promise<Map<string, Label>> {
  const map = new Map<string, Label>();
  const file = path.join(DATA, "labels.csv");
  if (!existsSync(file)) return map;
  for (const line of (await readFile(file, "utf8")).split(/\r?\n/).slice(1)) {
    const [name, label] = line.split(",").map((s) => s?.trim());
    const l = LABELS.find((x) => x.toLowerCase() === label?.toLowerCase());
    if (name && l) map.set(name, l);
  }
  return map;
}

type Mode = "sound" | "transcript" | "screen" | "combined";
const MODES: Mode[] = ["sound", "transcript", "screen", "combined"];

function subset(ev: Evidence, mode: Mode): Evidence {
  const off = "Excluded in this ablation.";
  if (mode === "combined") return ev;
  if (mode === "sound") return { media: ev.media, sound: ev.sound, gaps: { transcript: off, screen: off, vision: off } };
  if (mode === "transcript") return { media: ev.media, transcript: ev.transcript, talk: ev.talk, rubric: ev.rubric, gaps: { ...ev.gaps, screen: off, vision: off } };
  return { media: ev.media, screen: ev.screen, vision: ev.vision, gaps: { ...ev.gaps, transcript: off } };
}

const files = (await readdir(path.join(DATA, "samples"))).filter((f) => MEDIA.test(f)).sort();
const labels = await readLabels();
await mkdir(CACHE, { recursive: true });
await mkdir(REPORTS, { recursive: true });
const ai = makeClient(cfg, (s) => s > 0 && console.log(`  waiting ${s}s for rate limit`));
console.log(`samples=${files.length} labelled=${labels.size} cloudAi=${Boolean(ai)} vision=${cfg.allowCloudVision}`);

const rows: Record<string, unknown>[] = [];
for (const [i, name] of files.entries()) {
  const rec = `rec_${String(i + 1).padStart(2, "0")}`;
  const file = path.join(DATA, "samples", name);
  const cacheFile = path.join(CACHE, `${await fileHash(file)}.json`);
  let ev: Evidence | null = null;
  let cannot = false;
  const t0 = Date.now();
  if (existsSync(cacheFile)) ev = JSON.parse(await readFile(cacheFile, "utf8"));
  else {
    try {
      const media = await probe(file);
      const work = path.join(cfg.runtimeDir, `eval-${rec}`);
      await mkdir(work, { recursive: true });
      try {
        ev = await analyse(file, work, media, cfg, { stage: () => {}, progress: () => {}, ai, vision: cfg.allowCloudVision });
      } finally {
        await rm(work, { recursive: true, force: true }); // audio chunks and frames
      }
      await writeFile(cacheFile, JSON.stringify(ev));
    } catch (err) {
      if (!(err instanceof CannotAssess)) throw err;
      cannot = true;
    }
  }
  const truth = labels.get(name) ?? null;
  const row: Record<string, unknown> = { rec, truth, seconds: Math.round((Date.now() - t0) / 1000) };
  if (cannot || !ev) row.cannotAssess = true;
  else {
    row.durationMin = +(ev.media.durationSec / 60).toFixed(1);
    for (const m of MODES) {
      const r = buildReport(subset(ev, m), cfg);
      if (r.verdict.kind === "label") row[m] = `${r.verdict.label} ${r.verdict.score}`;
      if (m === "combined") {
        row.confidence = r.confidence.level;
        for (const d of r.dimensions) row[`dim_${d.key}`] = d.score;
      }
    }
    row.studentTurnsPer10 = ev.talk ? +ev.talk.studentTurnsPer10Min.toFixed(1) : null;
    row.studentShare = ev.talk ? +ev.talk.studentShare.toFixed(2) : null;
    row.longestTeacherMin = ev.talk ? +(ev.talk.longestTeacherRunSec / 60).toFixed(1) : null;
    row.snrDb = ev.sound ? +ev.sound.snrDb.toFixed(1) : null;
    row.screenChange = ev.screen ? +ev.screen.bigChangeShare.toFixed(2) : null;
    row.recognitionConf = ev.transcript ? +ev.transcript.recognitionConf.toFixed(2) : null;
    for (const [k, c] of Object.entries(ev.rubric?.criteria ?? {})) row[`c_${k}`] = c.score == null ? null : +c.score.toFixed(2);
  }
  rows.push(row);
  console.log(`${rec} truth=${truth ?? "-"} ${MODES.map((m) => `${m}=${row[m] ?? "-"}`).join(" ")}`);
}

const band = (l: string | null) => (l ? LABELS.indexOf(l.split(" ")[0] as Label) : -1);
const agreement = MODES.map((m) => {
  const scored = rows.filter((r) => r.truth && r[m]);
  const exact = scored.filter((r) => band(r[m] as string) === band(r.truth as string)).length;
  const within1 = scored.filter((r) => Math.abs(band(r[m] as string) - band(r.truth as string)) <= 1).length;
  return { mode: m, n: scored.length, exact, within1 };
});

const cols = Object.keys(Object.assign({}, ...rows));
const md = [
  `# Evaluation (${new Date().toISOString()})`,
  "",
  `Rubric ${cfg.rubric.version}. ${files.length} samples, ${labels.size} labelled. Agreement on this few samples is indicative, not accuracy.`,
  "",
  "| mode | labelled | exact | within one band |",
  "|---|---|---|---|",
  ...agreement.map((a) => `| ${a.mode} | ${a.n} | ${a.exact} | ${a.within1} |`),
  "",
  `| ${cols.join(" | ")} |`,
  `| ${cols.map(() => "---").join(" | ")} |`,
  ...rows.map((r) => `| ${cols.map((c) => r[c] ?? "").join(" | ")} |`),
].join("\n");
await writeFile(path.join(REPORTS, "evaluation.md"), md);
await writeFile(path.join(REPORTS, "evaluation.json"), JSON.stringify({ agreement, rows }, null, 2));
console.log(agreement.map((a) => `${a.mode}: exact ${a.exact}/${a.n}, within-one ${a.within1}/${a.n}`).join("\n"));
