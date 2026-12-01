// Fails if tracked files, staged files or any commit in history contain media, confidential
// folders, transcripts or secrets. Run before every commit (installed as a pre-commit hook).
import { execFileSync } from "node:child_process";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

const BAD_PATH = [
  [/(^|\/)(data|runtime|reports)\//, "confidential folder"],
  [/(^|\/)\.fixtures\//, "generated fixture"],
  [/\.(mp4|mkv|mov|webm|avi|m4a|mp3|wav|ogg|opus|flac|aac|png|jpe?g|gif|pdf)$/i, "media or document file"],
  [/\.(srt|vtt)$/i, "subtitle/transcript file"],
  [/transcript[^/]*\.(txt|json|csv|tsv|md)$/i, "transcript-like data file"],
  [/(^|\/)\.env(\.(?!example$)[^/]*)?$/, "environment file"],
];
const SECRET = [
  [/gsk_[A-Za-z0-9]{20,}/, "Groq API key"],
  [/sk-ant-[A-Za-z0-9-]{20,}/, "Anthropic API key"],
  [/AKIA[0-9A-Z]{16}/, "AWS access key"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key"],
  [/rnd_[A-Za-z0-9]{20,}/, "Render API key"],
  // Placeholders such as gsk_... or gsk_your_key_here are allowed; anything else assigned is not.
  [/GROQ_API_KEY\s*=\s*["']?(?!gsk_\.\.\.|gsk_your|<)[^\s"'#`]{4,}/, "secret value assigned in a file"],
];

const problems = [];
const checkPath = (p, where) => {
  for (const [re, why] of BAD_PATH) if (re.test(p)) problems.push(`${where}: ${p} (${why})`);
};

// 1. Tracked and staged paths.
const tracked = git("ls-files", "--cached").split("\n").filter(Boolean);
tracked.forEach((p) => checkPath(p, "tracked"));

// 2. Every path that ever existed in history.
let hasHistory = true;
try {
  execFileSync("git", ["rev-parse", "--verify", "HEAD"], { stdio: "ignore" });
} catch {
  hasHistory = false;
}
if (hasHistory) {
  const historic = new Set(git("log", "--all", "--name-only", "--pretty=format:").split("\n").filter(Boolean));
  for (const p of historic) if (!tracked.includes(p)) checkPath(p, "history");
}

// 3. Secrets in staged content and in every historic diff.
const scan = (text, where) => {
  for (const [re, why] of SECRET) if (re.test(text)) problems.push(`${where}: ${why}`);
};
for (const p of tracked) {
  if (p.endsWith(".env.example") || p === "scripts/check-repo.mjs") continue;
  try {
    scan(git("show", `:${p}`), `staged ${p}`);
  } catch {}
}
if (hasHistory) {
  const history = git("log", "--all", "-p", "--", ".", ":(exclude)scripts/check-repo.mjs", ":(exclude)**/.env.example");
  scan(history, "git history");
}

if (problems.length) {
  console.error("check-repo FAILED:\n" + [...new Set(problems)].map((p) => "  - " + p).join("\n"));
  process.exit(1);
}
console.log(`check-repo OK: ${tracked.length} tracked files, no media, confidential folders or secrets.`);
