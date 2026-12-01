# Approach (draft: update after the sample run)

**Approach.** I treated quality as observable teaching practice, not production polish. The app combines three evidence streams:

- **Transcript.** Whisper transcribes the class. A small model labels teacher and student turns. A larger model scores eight practices from 1 to 5 per window: open questions, checks for understanding, specific praise, correction, participation, opening, recap and time on task. Every score must cite a quote that the code then finds in the transcript. Unverified items are discarded, so the explanation cannot invent evidence.
- **Sound.** ffmpeg measures signal-to-noise and clipping. Both are relative, so volume does not matter.
- **Screen.** Sampled frames show slide changes and black video. A vision model labels teaching aids when permitted.

Deterministic code, not the model, combines six weighted dimensions into a score and band. Missing signals are reweighted, named and lower the confidence.

**What worked.** On synthetic classes the screen and pause measurements differed between a scripted good lesson and a poor one. A copy 12 dB quieter got an identical score. Repeat runs were identical. Unusable inputs returned "Cannot assess". A 60-minute file completed in 166 s at 239 MiB peak, within Render's free limits.

**What failed.** Sound alone rated the poor synthetic class "Excellent" because its audio was clean. Sound therefore carries only 10% of the score. Raw screen-change counts also mislead, since webcams move constantly, so they are report-only.

**Limitations.** Speaker roles are inferred from text, not voices. Children's speech is often misrecognised. Band thresholds are uncalibrated until the sample recordings are run. Free-tier rate limits can slow long classes. Accent, language, resolution and class length are deliberately ignored.
