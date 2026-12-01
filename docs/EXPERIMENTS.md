# Experiments

Aggregates only. No real recordings were used for anything below unless a section says so.

## Synthetic fixtures

`api/scripts/make-fixtures.sh` builds test classes with espeak-ng voices: a "good" class (goal stated, open questions, specific praise, kind correction, recap, slides changing every 15 s) and a "poor" class (lecture, long pauses, technical trouble, no questions, pink noise, frozen grey frame). It also builds edge cases: silent, noise only, 10 s, corrupt bytes, audio only, video without audio, and the good class 12 dB quieter.

## Results so far (synthetic, local Docker with Render's limits: 512 MB, 0.1 CPU)

| Experiment | Result |
|---|---|
| Sound pass speed, Opus default settings | about 6x real time (22 s for 2.2 min of audio) |
| Sound pass speed, Opus `compression_level 0`, 60 ms frames | about 16x real time (8 s for 2.2 min) |
| 60-minute synthetic class, upload to report (sound only) | 166 s total, peak container memory 239 MiB, runtime/ empty afterwards |
| 12 dB quieter copy of the same class | identical label and score |
| Same file twice | identical dimensions and label |
| Silent / noise-only / 10 s / corrupt / no-audio video | "Cannot assess" with a specific reason, no crash |
| Screen signals | good class: slide changes detected; poor class: 0% changes |
| Sound-only label | **failed as a quality measure**: the poor synthetic class scored "Excellent" because its audio is clean. This is why sound only feeds the 10% delivery dimension. |

## Full pipeline with Groq (synthetic classes only)

Whisper large-v3, gpt-oss-20b (roles), gpt-oss-120b (rubric) and qwen3.8-27b (vision). Each class is about 2.3 minutes long.

| Iteration | Good class | Poor class | What changed and why |
|---|---|---|---|
| 1. First run | Excellent 82 | Poor 31 | The poor class got a false strength, "children speak often". The teacher's line "my screen is not working" was labelled as a student, and 2 turns in 2.4 min became 8.4 turns per 10 min. |
| 2. Role prompt names teacher-only remarks; turn rates need at least 5 min of transcript and 5 turns | — | Poor 24 | The false strength disappeared. |
| 3. Silences of 15 s or more inserted into the rubric transcript as markers | Good 68 | Poor 9 | Time on task had been rated 4/5 in a class that is 67% silence, because the transcript hides silence. |
| 4. Comments must describe what was observed, not give advice | Good 68 | — | Strengths had read like advice ("the teacher should…"). |
| 5. Same file, no seed, run twice | Good 68, Average 64 | — | **The label flipped**: one criterion moved one step near the 65 boundary. |
| 6. Fixed `seed` added to every call, run three times | Good 70, 73, 72 | — | The label was stable. The remaining spread of 3 points is reported as "near a band boundary" in confidence. |

Other observations:

- **Quote verification:** 13 accepted and 1 discarded on the good class; 7 accepted and 1 discarded on the poor class. The discarded quotes were not in the transcript.
- **Vision model:** it correctly described the good fixture's video as a test pattern rather than teaching material, so visual aids scored 0. That is right for this fixture. It also shows the vision model is not just agreeing with the transcript.
- **Time:** 70–105 s per 2.3-minute class. Most of that is waiting on the vision model's limit of 8K tokens per minute, since 3 images count as about 6K tokens.

### Later run: vision quota and rubric variance

After about a dozen test runs in one day, the vision model returned a daily-limit error. The report named the gap ("Frame description failed (AI_DAILY_LIMIT)") and left visual aids out of the score. That reweighting, plus the rubric scoring two criteria one step higher (encouragement 4→5, understanding 3.5→4), moved the good class to Excellent 89, against 70–73 before.

Changes made:

- A step that was meant to run but failed now lowers confidence and names the failure.
- The rubric's one-step variation between runs, even at temperature 0 with a fixed seed, is listed as a limitation.
- Test runs on the deployed app should be limited, so the free daily vision quota is still available when evaluators test.

## Pending

- Sample recordings: not yet provided (the dataset link in the brief is a placeholder). When they arrive and the organiser permits the services, `api/scripts/evaluate.ts` compares sound-only, transcript-only, screen-only and combined labels with the provided labels and writes anonymised results to `reports/`.
