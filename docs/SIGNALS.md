# Signals: what is measured, what is scored, and why

Each signal is either **scored** (feeds one of the six rubric dimensions) or **report-only** (shown to the reader, never changes the label). A signal is report-only when it depends more on the recording setup than on the teaching, or when it can mean opposite things in different classes.

Dimension weights and band thresholds live in [`api/config/rubric.json`](../api/config/rubric.json): participation 25%, clarity and structure 20%, checking understanding and feedback 20%, encouragement 15%, visual aids 10%, delivery conditions 10%. A missing dimension is dropped and the rest are rescaled; confidence drops and the gap is named in the report.

## What is said (Groq Whisper + text models)

| Signal | How | Status | Why |
|---|---|---|---|
| Open questions | Rubric model, 1-5 per transcript window, with a verified quote | Scored: understanding and feedback | Explaining their reasoning is how children build understanding. |
| Checks for understanding | Same | Scored: understanding and feedback | Without checks the teacher cannot tell who is lost. |
| Correcting mistakes | Same; "not applicable" when no child was wrong | Scored: understanding and feedback | Kind, clear correction keeps children answering. |
| Specific praise | Same | Scored: encouragement and tone | Praise that names the behaviour tells a child what to repeat. |
| Student participation | Same | Scored: participation (half) | Children learn more when they talk and do. |
| Opening (goal stated) | Same, first window only | Scored: clarity and structure | Knowing the goal helps children focus. |
| Structure and recap | Same, end of class counts double | Scored: clarity and structure | Recap helps children remember after the call. |
| Time on task | Same | Scored: clarity and structure | Lost minutes come out of learning time. |
| Quote verification | Each quote must appear in the transcript (normalised, may span two lines); otherwise the item is discarded | Guard | Stops the model inventing evidence. Counts are shown in coverage. |
| Detected language, code-switching | Whisper language tag | Report-only, never scored | Language is not teaching quality. |
| Recognition confidence | exp(avg_logprob), duration-weighted | Lowers confidence only | Children's speech is often mis-recognised; that should reduce certainty, not the score. |
| Teacher speaking rate | Words per minute | Report-only | Comfortable rates depend on language and age group. |
| Question marks per 10 min | Count of teacher lines with "?" | Report-only | Cannot tell open from closed questions; the rubric does that. |

## Who speaks (estimated from the transcript)

Speaker roles come from a small text model (gpt-oss-20b) reading the transcript, because voice diarisation models cannot run on a free 512 MB server. Every number here is labelled as an estimate.

| Signal | Status | Why |
|---|---|---|
| Student turns per 10 min | Scored: participation (measured half) | Each turn is a child thinking aloud. 8 or more per 10 min scores full marks. |
| Student share of speech | Scored: participation | Below 15% means children mostly listen. |
| Longest teacher run without a student turn | Improvement when 6 min or more | Attention of young children fades after a few minutes of listening. |
| Wait after a teacher question | Report-only | Transcript timestamps are too rough to score wait time fairly. |
| Speech with unclear speaker | Lowers confidence above 30% | Signals that role-based numbers are unreliable. |

## How it sounds (ffmpeg, no AI)

| Signal | How | Status | Why |
|---|---|---|---|
| Signal-to-noise (dB) | Median active 1-s level minus the 10th-percentile level | Scored: delivery conditions | Children miss words near the noise floor. Relative, so volume does not matter. |
| Clipping share | 1-s windows peaking at or above -0.3 dBFS | Scored: delivery conditions | Distortion blurs consonants. |
| Sound activity share | Windows 12 dB above the noise floor | Report-only | Counts speech, music and noise alike. |
| Quiet stretches of 15 s or more | Runs of inactive windows | Report-only, on the timeline | Could be a stall, or children working. Not penalised. |
| Level variation while speaking | Standard deviation of active level | Report-only | Depends on microphone and room as much as on expressiveness. |
| Absolute loudness | Not used | Excluded | A test checks that a copy 12 dB quieter gets the same label. |

## What happens on screen

| Signal | How | Status | Why |
|---|---|---|---|
| Teaching aids, annotation, legibility | Vision model (qwen3.8-27b) labels 6 evenly spaced frames | Scored: visual aids (only when vision is permitted) | What children see carries much of an online lesson. |
| Black frames | 8-48 tiny greyscale frames sampled by seeking; mean brightness | Scored: 20% of delivery conditions | A black screen leaves children with nothing to look at. |
| Large screen changes | Mean pixel difference between consecutive samples | Report-only, on the timeline | A webcam-only class also changes, so change rate alone is misleading. |
| Unchanged picture | Zero difference between samples | Report-only | A still slide during discussion is normal. |
| Video resolution, camera quality | Not used | Excluded | Equipment is not teaching quality. |

## Misleading signals, deliberately neutralised

- **Accent, language, code-switching**: the rubric prompt says they are not teaching quality; language is report-only.
- **Loudness**: only relative measures are used (tested with a 12 dB quieter copy).
- **Class length**: not scored; only the 60-second minimum and the server's maximum are checked.
- **Silence during student work**: not penalised on its own.
- **Resolution and camera quality**: not measured.
- **Model-generated evidence**: any rubric item without a quote that really appears in the transcript is dropped.
