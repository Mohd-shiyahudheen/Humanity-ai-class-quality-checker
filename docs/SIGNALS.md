# Signals: what is measured, what is scored, and why

Each signal is either **scored** (feeds a rubric dimension) or **report-only** (shown to the reader, never changes the label). A signal is report-only when it depends more on the recording setup than on the teaching, or when it can mean opposite things in different contexts.

## Sound (ffmpeg, no AI)

| Signal | How | Status | Why |
|---|---|---|---|
| Signal-to-noise (dB) | Median level of active 1-s windows minus the 10th-percentile level (noise floor) | Scored: delivery conditions | Children miss words that sit near the noise floor. It is relative, so recording volume does not affect it. |
| Clipping share | Share of 1-s windows whose peak is at or above -0.3 dBFS | Scored: delivery conditions | Distortion blurs consonants, which hurts comprehension for young listeners. |
| Sound activity share | Share of windows more than 12 dB above the noise floor | Report-only | It counts speech, music and noise alike, so it does not measure teaching by itself. |
| Quiet stretches ≥ 15 s | Runs of inactive windows | Report-only, shown on the timeline | Quiet can be a stall, or students working on a task. Without the transcript there is no way to tell, so it is not penalised. |
| Level variation while speaking | Standard deviation of active-window level | Report-only | Depends on microphone and room as much as on expressiveness. |
| Absolute loudness | Not used | Excluded | A quiet recording of a great class is still a great class. A test checks that a copy 12 dB quieter gets the same label. |

## Deliberately excluded or neutralised

- **Accent, language and code-switching**: must not raise or lower the score. Transcription quality is reported as a confidence factor instead.
- **Video resolution and camera quality**: not measured as quality signals.
- **Class length**: not scored. Only the minimum (60 s) and the server's maximum duration are checked.
- **Silence during student work**: not penalised on its own (see quiet stretches above).

Transcript, speaker-role and screen signals are added in later phases.
