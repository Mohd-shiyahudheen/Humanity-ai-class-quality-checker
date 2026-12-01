import type { Config } from "../config.js";
import type { MediaInfo } from "../media/probe.js";
import type { Improvement, Observation, Report } from "../schemas.js";
import { combine, type DimensionInput } from "../scoring/score.js";
import { deliveryScore, type SoundSignals } from "../signals/sound.js";
import { db, mins, pct } from "./format.js";

export interface Evidence {
  media: MediaInfo;
  sound?: SoundSignals;
}

const meta = (cfg: Config) => ({
  rubricVersion: cfg.rubric.version,
  calibrated: cfg.rubric.calibrated,
  generatedAt: new Date().toISOString(),
});

export function cannotAssessReport(reason: string, media: MediaInfo | undefined, cfg: Config): Report {
  return {
    verdict: { kind: "cannot_assess", reason },
    confidence: { level: "high", reasons: ["The input itself is unusable, so no quality label is given."] },
    dimensions: [],
    strengths: [],
    improvements: [],
    timeline: [],
    measuredNotScored: [],
    coverage: [],
    limitations: [],
    media: media ?? { durationSec: 0, hasAudio: false, hasVideo: false, container: "unknown" },
    ...meta(cfg),
  };
}

export function buildReport(ev: Evidence, cfg: Config): Report {
  const { media, sound } = ev;
  const strengths: Observation[] = [];
  const improvements: Improvement[] = [];
  const timeline: Report["timeline"] = [];
  const measuredNotScored: Report["measuredNotScored"] = [];
  const dims: Record<string, DimensionInput> = {};

  if (sound) {
    const deliveryEvidence: Observation[] = [
      {
        text: "Speech level above background noise",
        measure: db(sound.snrDb),
        why: "Children lose words that sit close to the noise floor, especially on laptop speakers.",
      },
      {
        text: "Share of 1-second windows that clip (distort)",
        measure: pct(sound.clippedShare),
        why: "Clipped audio sounds harsh and blurs consonants, which matters for young listeners.",
      },
    ];
    dims.delivery_conditions = { score: deliveryScore(sound), evidence: deliveryEvidence };

    if (sound.snrDb >= 18)
      strengths.push({
        text: "Speech stands well clear of background noise",
        measure: `signal-to-noise ${db(sound.snrDb)}`,
        why: "Children can follow the teacher without straining to separate voice from noise.",
      });
    else if (sound.snrDb < 12)
      improvements.push({
        text: "Speech sits close to the background noise",
        measure: `signal-to-noise ${db(sound.snrDb)}`,
        why: "Low audibility makes children miss instructions and tire sooner.",
        action: "Use a headset microphone and ask students to mute when not speaking.",
      });
    if (sound.clippedShare > 0.01)
      improvements.push({
        text: "Audio distorts at peaks",
        measure: `${pct(sound.clippedShare)} of seconds clip`,
        why: "Distortion blurs words, which hurts comprehension for young listeners.",
        action: "Lower the microphone input gain until peaks stop hitting the limit.",
      });

    for (const g of [...sound.longGaps].sort((a, b) => b.durationSec - a.durationSec).slice(0, 5)) {
      timeline.push({ atSec: g.startSec, text: `Quiet stretch of ${Math.round(g.durationSec)} s` });
    }
    measuredNotScored.push(
      {
        name: "Sound activity",
        value: pct(sound.activeShare),
        why: "Includes speech, music and noise alike, so it is not a measure of teaching on its own.",
      },
      {
        name: "Quiet stretches longer than " + cfg.rubric.sound.longGapSec + " s",
        value: `${sound.longGaps.length} (${pct(sound.longGapShare)} of the class)`,
        why: "Quiet can mean students are working, so it is not penalised without transcript context.",
      },
      {
        name: "Level variation while speaking",
        value: db(sound.levelVariationDb),
        why: "Depends on microphone and room as much as on expressiveness, so it is not scored.",
      },
    );
  }

  const notBuilt = "Not measured in this version.";
  for (const key of Object.keys(cfg.rubric.dimensions)) {
    if (!dims[key]) dims[key] = { score: null, evidence: [], missingReason: notBuilt };
  }

  const scored = combine(dims, cfg.rubric);
  timeline.sort((a, b) => a.atSec - b.atSec);

  const confidenceReasons = [
    `Only ${pct(scored.weightCoverage)} of the rubric weight was measured; missing parts are listed below.`,
  ];
  if (!cfg.rubric.calibrated) confidenceReasons.push("Score bands are not yet calibrated against labelled sample classes.");

  return {
    verdict: { kind: "label", label: scored.label, score: scored.score },
    confidence: { level: scored.weightCoverage >= 0.8 ? "medium" : "low", reasons: confidenceReasons },
    dimensions: scored.dimensions,
    strengths,
    improvements,
    timeline,
    measuredNotScored,
    coverage: [
      { signal: "Sound", status: sound ? "measured" : "not_assessed", note: sound ? `${mins(media.durationSec)} analysed` : "No audio track." },
      { signal: "Transcript", status: "not_assessed", note: notBuilt },
      { signal: "Screen", status: "not_assessed", note: notBuilt },
    ],
    limitations: [
      "This is a provisional label from sound conditions only; it says nothing yet about teaching content.",
    ],
    media: { durationSec: media.durationSec, hasAudio: media.hasAudio, hasVideo: media.hasVideo, container: media.container },
    ...meta(cfg),
  };
}
