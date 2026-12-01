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

## Pending

- Real Groq run on the synthetic classes (needs `GROQ_API_KEY`).
- Sample recordings: not yet provided (the dataset link in the brief is a placeholder). When they arrive and the organiser permits the services, `api/scripts/evaluate.ts` compares sound-only, transcript-only, screen-only and combined labels with the provided labels and writes anonymised results to `reports/`.
