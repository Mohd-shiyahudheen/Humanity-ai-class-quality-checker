# Class quality check

Rates a recording of an online class for children as **Poor, Average, Good or Excellent** and explains why. Every observation carries a timestamp, a quote or a measured value.

It examines three things:

- **What is said.** Whisper transcribes the class. A text model labels who is speaking and scores eight teaching practices (open questions, checks for understanding, praise, correction, participation, opening, recap, time on task). Each score must be backed by a quote that really appears in the transcript.
- **How it sounds.** ffmpeg measures signal-to-noise, clipping and quiet stretches. Only relative measures are used, so volume doesn't matter.
- **What happens on screen.** Sampled frames give slide changes and black or frozen video. A vision model can describe teaching aids, but only when that is permitted.

Plain code, not a model, combines six weighted dimensions into a 0–100 score and the label. Weights and band thresholds are in [`api/config/rubric.json`](api/config/rubric.json). The model never picks the label. [`docs/SIGNALS.md`](docs/SIGNALS.md) lists which signals are scored, which are report-only, and why.

## Architecture

```
browser ──(upload or link, direct)──> Render: Express API + ffmpeg (Docker)
   │                                     ├─ ffmpeg: sound pass, Opus chunks, frame samples
   │                                     └─ Groq: Whisper, gpt-oss-20b (roles), gpt-oss-120b (rubric), qwen3.8 (vision)
   └── Vercel: Next.js page (UI only; never receives recordings, transcripts or reports)
```

- `api/`: Express (TypeScript), Zod schemas, in-memory job store that runs one job at a time.
  - `POST /analyses` accepts a multipart upload or `{ "link": "https://…" }`.
  - `GET /analyses/:id` returns the stage, progress and result.
  - `GET /health`.
  - Analysis routes need the `x-access-code` header.
- `web/`: one Next.js page. It wakes the server, uploads with progress, polls the job and shows the report.
- No database, analytics or telemetry. Each job's files are deleted in a `finally` block, and logs hold only job IDs, stages, timings and error codes.

## Run locally

You need Node 24 and Docker. ffmpeg runs inside the API image, so you don't need it installed locally.

```bash
# API (in Docker, with ffmpeg)
cd api
cp .env.example .env            # fill in the values yourself; never commit .env
docker build --target prod -t cq-api .
docker run --rm -p 8080:8080 --env-file .env cq-api

# Web
cd web
npm install
NEXT_PUBLIC_API_URL=http://localhost:8080 npm run dev   # http://localhost:3000
```

Tests and synthetic fixtures (espeak-ng voices, no real data):

```bash
cd api
docker build --target dev -t cq-api-dev .
docker run --rm -v "$PWD/.fixtures:/app/.fixtures" cq-api-dev npm run fixtures
docker run --rm -v "$PWD/.fixtures:/app/.fixtures" cq-api-dev npm test
```

At the repository root, `npm run check` fails if tracked files or git history contain media, confidential folders or secrets. `npm run hooks` installs it as a pre-commit hook.

## Deploy

**Render (API):** create a New Blueprint from this repository. It reads [`render.yaml`](render.yaml): Docker, free plan, health check `/health`. Then set the environment variables in the dashboard.

**Vercel (web):** import the repository, set Root Directory to `web`, and set `NEXT_PUBLIC_API_URL` to the Render URL.

### Environment variables (names only)

| Name | Where | Purpose |
|---|---|---|
| `APP_ACCESS_CODE` | Render | Required header for analysis routes. Share it privately. |
| `ALLOWED_ORIGINS` | Render | Comma-separated web origins allowed by CORS (the Vercel URL). |
| `GROQ_API_KEY` | Render only | Groq key. Never put it in `web/`. |
| `ALLOW_CLOUD_AI` | Render | `true` enables Groq transcription and rubric. Off by default. |
| `ALLOW_CLOUD_VISION` | Render | `true` sends 6 frames per class to the vision model. Off by default. |
| `MAX_UPLOAD_MB`, `MAX_DURATION_MIN` | Render | Input limits shown in the UI (defaults: 500 MB, 90 min). |
| `NEXT_PUBLIC_API_URL` | Vercel | Public URL of the Render API. |

## Free-tier limits

- **Render free:** 512 MB RAM, 0.1 CPU, and no persistent disk. The server sleeps after 15 minutes idle and takes about a minute to wake; the page says so. It can restart at any time, and a lost job shows a "submit again" message.
- **Throughput:** one job at a time. A 60-minute synthetic class took 166 s for the local stages at 0.1 CPU, with 239 MiB peak memory.
- **Groq free tier:**
  - Text models: 8K tokens per minute, so rubric calls are paced. A 429 response waits for `retry-after` and the UI shows the wait.
  - Whisper: 7,200 audio seconds per hour. If the quota runs out mid-class, the transcribed part is kept and the coverage is shown.
- **Vercel** serves only static pages.

## Data handling

The class recordings show children. The organiser permits processing only on the services they name.

- Cloud AI is **off by default** (`ALLOW_CLOUD_AI=false`, `ALLOW_CLOUD_VISION=false`) until that permission exists. Without it, the app reports sound and screen signals only, and names what wasn't assessed.
- Uploads stream to disk, never into memory. They are deleted as soon as the job ends, as are the derived audio chunks and frames.
- Results stay in memory for 30 minutes.
- Enable Zero Data Retention in Groq's Data Controls before processing real recordings.
- `.gitignore` excludes `data/`, `runtime/`, `reports/`, media files and `.env` files.
