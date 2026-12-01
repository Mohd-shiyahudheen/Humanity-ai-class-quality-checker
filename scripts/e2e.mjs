// End-to-end check against a running API, for SYNTHETIC fixtures only.
// Usage: E2E_ACCESS_CODE=... node scripts/e2e.mjs <apiUrl> <file-or-https-link>
// Prints only labels, scores, stages and timings - never report text.
import { openAsBlob } from "node:fs";
import path from "node:path";

const [apiUrl, input] = process.argv.slice(2);
const code = process.env.E2E_ACCESS_CODE;
if (!apiUrl || !input || !code) {
  console.error("usage: E2E_ACCESS_CODE=... node scripts/e2e.mjs <apiUrl> <file-or-link>");
  process.exit(2);
}
const t0 = Date.now();
const secs = () => ((Date.now() - t0) / 1000).toFixed(1);
const headers = { "x-access-code": code };

let res;
if (input.startsWith("https://") || input.startsWith("http://")) {
  res = await fetch(`${apiUrl}/analyses`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ link: input }) });
} else {
  const form = new FormData();
  form.append("file", await openAsBlob(input), path.basename(input));
  res = await fetch(`${apiUrl}/analyses`, { method: "POST", headers, body: form });
}
const created = await res.json();
if (!res.ok) {
  console.log(`[${secs()}s] rejected: HTTP ${res.status} ${created.error?.code}`);
  process.exit(1);
}
console.log(`[${secs()}s] accepted ${created.id}`);

let lastStage = "";
for (;;) {
  const r = await fetch(`${apiUrl}/analyses/${created.id}`, { headers });
  const job = await r.json();
  if (!r.ok) {
    console.log(`[${secs()}s] poll failed: HTTP ${r.status} ${job.error?.code}`);
    process.exit(1);
  }
  if (job.stage !== lastStage) {
    console.log(`[${secs()}s] stage ${job.stage}`);
    lastStage = job.stage;
  }
  if (job.stage === "failed") {
    console.log(`[${secs()}s] FAILED ${job.error.code}`);
    process.exit(1);
  }
  if (job.stage === "done") {
    const v = job.result.verdict;
    console.log(`[${secs()}s] DONE verdict=${v.kind === "label" ? `${v.label} score=${v.score}` : "cannot_assess"} confidence=${job.result.confidence.level}`);
    console.log("dimensions:", job.result.dimensions.map((d) => `${d.key}=${d.score ?? "-"}`).join(" "));
    break;
  }
  await new Promise((r) => setTimeout(r, 2000));
}
