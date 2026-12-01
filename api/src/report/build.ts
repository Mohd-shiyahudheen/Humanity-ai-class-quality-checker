import { CRITERIA, type Criterion, type RubricResult } from "../ai/rubric.js";
import { visualAidsScore, type FrameView } from "../ai/vision.js";
import type { Config } from "../config.js";
import type { ScreenSignals } from "../media/frames.js";
import type { MediaInfo } from "../media/probe.js";
import type { Improvement, Observation, Report } from "../schemas.js";
import { combine, type DimensionInput } from "../scoring/score.js";
import { deliveryScore, type SoundSignals } from "../signals/sound.js";
import type { TalkSignals, Transcript } from "../signals/transcript.js";
import { db, mins, pct, ts } from "./format.js";

/** Everything measured for one recording. Missing parts carry the reason they are missing. */
export interface Evidence {
  media: MediaInfo;
  sound?: SoundSignals;
  screen?: ScreenSignals;
  vision?: FrameView[];
  transcript?: Transcript;
  talk?: TalkSignals;
  rubric?: RubricResult;
  gaps: Partial<Record<"transcript" | "roles" | "screen" | "vision" | "rubric", string>>;
}

const meta = (cfg: Config) => ({ bands: cfg.rubric.bands, rubricVersion: cfg.rubric.version, calibrated: cfg.rubric.calibrated, generatedAt: new Date().toISOString() });
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const to100 = (s: number) => Math.round(((s - 1) / 4) * 100);
const mean = (xs: (number | null | undefined)[]) => {
  const v = xs.filter((x): x is number => typeof x === "number");
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};
const quote = (q: string) => `“${q.length > 140 ? q.slice(0, 137) + "…" : q}”`;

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

type Ranked<T> = T & { rank: number };

export function buildReport(ev: Evidence, cfg: Config): Report {
  const { media, sound, screen, vision, transcript, talk, rubric } = ev;
  const strengths: Ranked<Observation>[] = [];
  const improvements: Ranked<Improvement>[] = [];
  const timeline: Report["timeline"] = [];
  const notScored: Report["measuredNotScored"] = [];
  const dims: Record<string, DimensionInput> = {};
  const crit = (k: Criterion) => rubric?.criteria[k];
  const critScore = (k: Criterion) => {
    const s = crit(k)?.score;
    return s == null ? null : to100(s);
  };
  const critEvidence = (k: Criterion): Observation[] =>
    (crit(k)?.evidence ?? []).slice(0, 2).map((e) => ({ text: CRITERIA[k].label, measure: `${ts(e.atSec)} ${quote(e.quote)}`, why: CRITERIA[k].why, atSec: e.atSec }));
  const rubricGap = ev.gaps.rubric ?? ev.gaps.transcript ?? "Transcript not available.";

  // ---- Rubric criteria become strengths or improvements, each anchored to a verified quote.
  const quoteMoments = new Map<string, { atSec: number; labels: string[]; quote: string; scores: number[] }>();
  if (rubric) {
    for (const k of Object.keys(CRITERIA) as Criterion[]) {
      const c = rubric.criteria[k];
      if (c.score == null || c.evidence.length === 0) continue;
      const e = c.evidence[0]!;
      const text = c.comments[0] ?? CRITERIA[k].label;
      const measure = `${ts(e.atSec)} ${quote(e.quote)} (scored ${c.score.toFixed(1)} of 5)`;
      if (c.score >= 3.75) strengths.push({ text, measure, why: CRITERIA[k].why, atSec: e.atSec, rank: c.score });
      else if (c.score <= 2.5) improvements.push({ text, measure, why: CRITERIA[k].why, atSec: e.atSec, action: CRITERIA[k].action, rank: 5 - c.score });
      const key = `${Math.round(e.atSec)}|${e.quote}`;
      const moment = quoteMoments.get(key) ?? { atSec: e.atSec, labels: [], quote: e.quote, scores: [] };
      moment.labels.push(CRITERIA[k].label);
      moment.scores.push(c.score);
      quoteMoments.set(key, moment);
    }
    // One timeline line per quote, even when it is evidence for several criteria.
    for (const m of quoteMoments.values()) {
      const avg = m.scores.reduce((a, b) => a + b, 0) / m.scores.length;
      const kind = avg >= 3.75 ? "strength" : avg <= 2.5 ? "concern" : "neutral";
      timeline.push({ atSec: m.atSec, kind, text: `${m.labels.join(", ")}: ${quote(m.quote)}` });
    }
  }

  // ---- Participation and interaction: measured turn-taking plus the rubric's judgement.
  if (talk || rubric) {
    let measured: number | null = null;
    const evidence: Observation[] = [];
    // Rates per 10 minutes are unstable on short recordings: measure turn-taking only from 5 minutes of transcript.
    if (talk && transcript && transcript.coveredSec >= 300) {
      const turns = clamp01(talk.studentTurnsPer10Min / 8);
      const share = talk.studentShare < 0.15 ? talk.studentShare / 0.15 : 1;
      measured = Math.round(100 * (0.6 * turns + 0.4 * share));
      evidence.push(
        { text: "Student speaking turns (estimated)", measure: `${talk.studentTurns} turns, ${talk.studentTurnsPer10Min.toFixed(1)} per 10 min`, why: "Each turn is a moment a child is actively thinking aloud." },
        { text: "Share of speech by students (estimated)", measure: pct(talk.studentShare), why: "Children who mostly listen learn less than children who talk and do." },
      );
      if (talk.studentTurnsPer10Min >= 6 && talk.studentTurns >= 5)
        strengths.push({ text: "Children get to speak often", measure: `${talk.studentTurns} student turns, ${talk.studentTurnsPer10Min.toFixed(1)} per 10 min`, why: "Frequent turns keep every child engaged and let the teacher hear their thinking.", rank: 4 });
      else if (talk.studentTurnsPer10Min < 2.5)
        improvements.push({ text: "Children rarely speak", measure: `${talk.studentTurns} student turns, ${talk.studentTurnsPer10Min.toFixed(1)} per 10 min`, why: "When children only listen, attention drops quickly, especially online.", action: CRITERIA.student_participation.action, rank: 3 });
    }
    if (talk && talk.longestTeacherRunSec >= 360) {
      improvements.push({
        text: "Long stretch of uninterrupted teacher talk",
        measure: `${mins(talk.longestTeacherRunSec)} from ${ts(talk.longestTeacherRunAt)}`,
        why: "Young children's attention fades after a few minutes of listening.",
        action: "Break explanations every 3 to 4 minutes with a question or a quick task for the children.",
        atSec: talk.longestTeacherRunAt,
        rank: 2 + talk.longestTeacherRunSec / 600,
      });
      timeline.push({ atSec: talk.longestTeacherRunAt, kind: "concern", durationSec: talk.longestTeacherRunSec, text: `Teacher talks without a student turn for ${mins(talk.longestTeacherRunSec)}` });
    }
    dims.participation = { score: mean([measured, critScore("student_participation")]), evidence: [...evidence, ...critEvidence("student_participation")] };
  } else dims.participation = { score: null, evidence: [], missingReason: rubricGap };

  const rubricDim = (keys: Criterion[]): DimensionInput =>
    rubric ? { score: mean(keys.map(critScore)), evidence: keys.flatMap(critEvidence), missingReason: "No verifiable evidence for these criteria." } : { score: null, evidence: [], missingReason: rubricGap };
  dims.clarity_structure = rubricDim(["opening", "structure_recap", "off_task_time"]);
  dims.understanding_feedback = rubricDim(["checks_for_understanding", "correction_of_mistakes", "open_questions"]);
  dims.encouragement_tone = rubricDim(["specific_praise"]);

  // ---- Visual teaching aids: only scored from the vision model; frame statistics are report-only.
  const visScore = vision ? visualAidsScore(vision) : null;
  if (vision && visScore !== null) {
    const aids = vision.filter((v) => v.teaching_aid);
    const example = aids[0] ?? vision[0]!;
    dims.visual_aids = {
      score: visScore,
      evidence: vision.slice(0, 6).map((v) => ({ text: v.description, measure: `${ts(v.t)} ${v.screen_type.replace(/_/g, " ")}${v.annotation_visible ? ", annotated" : ""}`, why: "What children see on screen carries much of an online lesson.", atSec: v.t })),
    };
    const line = `${aids.length} of ${vision.length} sampled frames show a teaching aid (e.g. ${ts(example.t)}: ${example.description})`;
    if (aids.length / vision.length >= 0.6) strengths.push({ text: "Lesson is supported by visual material on screen", measure: line, why: "Pictures and worked examples help children follow ideas they cannot yet hold in words.", atSec: example.t, rank: 3.5 });
    else if (aids.length / vision.length < 0.34)
      improvements.push({ text: "Little visual teaching material on screen", measure: line, why: "Young children follow abstract ideas much better with something to look at.", action: "Share a slide, whiteboard or worksheet for each main idea, and draw on it while explaining.", rank: 2.5 });
  } else dims.visual_aids = { score: null, evidence: [], missingReason: ev.gaps.vision ?? (media.hasVideo ? "Frames were not examined by a vision model." : "Audio-only recording.") };

  // ---- Delivery conditions: audibility, plus black screen time when there is video.
  if (sound) {
    let score = deliveryScore(sound);
    if (screen) score = Math.round(0.8 * score + 0.2 * 100 * (1 - screen.blackShare));
    dims.delivery_conditions = {
      score,
      evidence: [
        { text: "Speech level above background noise", measure: db(sound.snrDb), why: "Children lose words that sit close to the noise floor, especially on laptop speakers." },
        { text: "Seconds with clipped (distorted) audio", measure: pct(sound.clippedShare), why: "Clipping blurs consonants, which matters for young listeners." },
        ...(screen ? [{ text: "Sampled frames that are black", measure: pct(screen.blackShare), why: "A black screen leaves children with nothing to look at." }] : []),
      ],
    };
    if (sound.snrDb >= 18) strengths.push({ text: "Speech is clear of background noise", measure: `signal-to-noise ${db(sound.snrDb)}`, why: "Children can follow without straining to separate voice from noise.", rank: 1.5 });
    else if (sound.snrDb < 12)
      improvements.push({ text: "Speech sits close to the background noise", measure: `signal-to-noise ${db(sound.snrDb)}`, why: "Low audibility makes children miss instructions and tire sooner.", action: "Use a headset microphone and ask students to mute when not speaking.", rank: 2 });
    if (sound.clippedShare > 0.01)
      improvements.push({ text: "Audio distorts at peaks", measure: `${pct(sound.clippedShare)} of seconds clip`, why: "Distortion blurs words, which hurts comprehension for young listeners.", action: "Lower the microphone input gain until peaks stop hitting the limit.", rank: 1.5 });
    for (const g of [...sound.longGaps].sort((a, b) => b.durationSec - a.durationSec).slice(0, 6)) timeline.push({ atSec: g.startSec, kind: "quiet", durationSec: g.durationSec, text: `Quiet for ${Math.round(g.durationSec)} s` });
    notScored.push(
      { name: "Sound activity", value: pct(sound.activeShare), why: "Counts speech, music and noise alike, so it is not a measure of teaching on its own." },
      { name: `Quiet stretches of ${cfg.rubric.sound.longGapSec} s or more`, value: `${sound.longGaps.length} (${pct(sound.longGapShare)} of the class)`, why: "Quiet can mean children are working on a task, so it is not penalised." },
      { name: "Level variation while speaking", value: db(sound.levelVariationDb), why: "Depends on microphone and room as much as on expressiveness." },
    );
  } else dims.delivery_conditions = { score: null, evidence: [], missingReason: "No audio track." };

  if (screen) {
    if (screen.blackShare > 0.2)
      improvements.push({ text: "Screen is black for much of the class", measure: `${pct(screen.blackShare)} of sampled frames`, why: "Children lose the visual thread of the lesson.", action: "Keep the camera or a shared screen on throughout, and check sharing before class.", rank: 2.5 });
    for (const t of screen.bigChanges.slice(0, 12)) timeline.push({ atSec: t, kind: "screen", text: "Screen content changes (new slide, page or scene)" });
    notScored.push(
      { name: "Screen changes between samples", value: `${pct(screen.bigChangeShare)} of ${screen.samples - 1} intervals (every ${Math.round(screen.intervalSec)} s)`, why: "Shows pacing of visual material, but a webcam-only class also changes, so it is not scored." },
      {
        name: "Unchanged picture between samples",
        value: screen.longestStillSec > 0 ? `${pct(screen.frozenShare)}; longest ${mins(screen.longestStillSec)} from ${ts(screen.longestStillAt)}` : "none",
        why: "A still slide while discussing it is normal, so this is not penalised.",
      },
    );
  }
  if (talk && transcript) {
    notScored.push(
      { name: "Teacher questions (lines ending in '?')", value: `${talk.teacherQuestions} (${talk.questionsPer10Min.toFixed(1)} per 10 min)`, why: "Counting question marks cannot tell open from closed questions; the rubric judges that instead." },
      { name: "Median wait after a teacher question", value: talk.medianResponseGapSec == null ? "no answered questions found" : `${talk.medianResponseGapSec.toFixed(1)} s`, why: "Wait time helps children think, but transcript timing is too rough to score it." },
      { name: "Teacher speaking rate", value: `${Math.round(talk.teacherWpm)} words per minute`, why: "Comfortable rates vary with language and age group." },
      { name: "Detected language", value: transcript.language, why: "Language and code-switching are not quality signals and never change the score." },
      { name: "Speech recognition confidence", value: pct(transcript.recognitionConf), why: "Low values mean quotes and roles may be wrong; it lowers confidence, not the score." },
      { name: "Speech with unclear speaker", value: pct(talk.unclearShare), why: "Speaker roles are estimated from text, not voices." },
    );
  }

  const scored = combine(dims, cfg.rubric);

  // ---- Confidence: starts high and drops for each known weakness.
  const reasons: string[] = [];
  let level = 2;
  const down = (why: string) => {
    level = Math.max(0, level - 1);
    reasons.push(why);
  };
  if (scored.weightCoverage < 0.5) {
    level = 0;
    reasons.push(`Only ${pct(scored.weightCoverage)} of the rubric weight could be measured.`);
  } else if (scored.weightCoverage < 0.85) down(`${pct(scored.weightCoverage)} of the rubric weight was measured; missing parts are listed below.`);
  // A step that was meant to run but failed changes the weighting, so the label is less certain.
  const failed = Object.values(ev.gaps).filter((g): g is string => Boolean(g?.includes("failed")));
  if (failed.length) down(`Part of the analysis failed and was left out of the score: ${failed.join(" ")}`);
  if (transcript && transcript.recognitionConf < 0.55) down(`Speech recognition confidence is low (${pct(transcript.recognitionConf)}), so quotes and roles may be wrong.`);
  if (transcript?.stoppedReason || (rubric && rubric.windowsScored < rubric.windowsTotal)) down("Only part of the class was transcribed or scored; see coverage.");
  if (talk && talk.unclearShare > 0.3) down(`The speaker could not be identified for ${pct(talk.unclearShare)} of speech.`);
  const bands = Object.values(cfg.rubric.bands);
  if (bands.some((b) => Math.abs(scored.score - b) <= 3)) down(`The score ${scored.score} is within 3 points of a band boundary.`);
  if (!cfg.rubric.calibrated) {
    level = Math.min(level, 1);
    reasons.push("Score bands are not yet calibrated against labelled sample classes.");
  }
  if (reasons.length === 0) reasons.push("All signals were measured with good recognition quality.");

  // ---- Coverage and limitations.
  const coverage: Report["coverage"] = [
    { signal: "Sound", status: sound ? "measured" : "not_assessed", note: sound ? `${mins(media.durationSec)} analysed with ffmpeg.` : "No audio track." },
    transcript
      ? { signal: "Transcript", status: transcript.stoppedReason ? "partial" : "measured", note: `${mins(transcript.coveredSec)} of ${mins(transcript.totalSec)} transcribed (${transcript.segments.length} segments)${transcript.stoppedReason ? `; stopped early: ${transcript.stoppedReason}` : ""}.` }
      : { signal: "Transcript", status: "not_assessed", note: ev.gaps.transcript ?? "Not run." },
    talk ? { signal: "Speaker roles", status: "measured", note: "Estimated by a text model from the transcript, not from voices." } : { signal: "Speaker roles", status: "not_assessed", note: ev.gaps.roles ?? ev.gaps.transcript ?? "Not run." },
    rubric
      ? { signal: "Teaching rubric", status: rubric.windowsScored < rubric.windowsTotal ? "partial" : "measured", note: `${rubric.windowsScored} of ${rubric.windowsTotal} transcript parts scored; ${rubric.acceptedQuotes} quotes verified, ${rubric.rejectedQuotes} discarded as not found in the transcript.` }
      : { signal: "Teaching rubric", status: "not_assessed", note: rubricGap },
    screen ? { signal: "Screen changes", status: "measured", note: `${screen.samples} frames sampled every ${Math.round(screen.intervalSec)} s.` } : { signal: "Screen changes", status: "not_assessed", note: ev.gaps.screen ?? (media.hasVideo ? "Frames could not be read." : "Audio-only recording.") },
    vision ? { signal: "Screen content (vision model)", status: "measured", note: `${vision.length} frames described.` } : { signal: "Screen content (vision model)", status: "not_assessed", note: ev.gaps.vision ?? "Not run." },
  ];
  const limitations = [
    "Speaker roles come from the transcript text, not from voices, so student and teacher talk shares are estimates.",
    "Speech recognition is less accurate for children's voices and overlapping speech; quiet children may be missed.",
    "The AI rubric can score a criterion one step differently on a repeat run, so scores near a band boundary may change band.",
    ...(cfg.rubric.calibrated ? [] : ["Weights and band thresholds are set from teaching research and synthetic tests, not yet tuned on labelled classes."]),
    ...(vision ? [`Only ${vision.length} frames were shown to the vision model, so brief visual moments can be missed.`] : []),
    "Accent, language, video resolution, loudness and class length are deliberately not scored.",
  ];

  const top = <T extends { rank: number }>(xs: T[]) => xs.sort((a, b) => b.rank - a.rank).slice(0, 5).map(({ rank: _r, ...rest }) => rest);
  const seen = new Set<string>();
  const tl = timeline
    .sort((a, b) => a.atSec - b.atSec)
    .filter((t) => {
      const k = `${Math.round(t.atSec)}|${t.text}`;
      return seen.has(k) ? false : (seen.add(k), true);
    })
    .slice(0, 40)
    .map((t) => ({ ...t, atSec: Math.round(t.atSec) }));

  return {
    verdict: { kind: "label", label: scored.label, score: scored.score },
    confidence: { level: (["low", "medium", "high"] as const)[level]!, reasons },
    dimensions: scored.dimensions,
    strengths: top(strengths),
    improvements: top(improvements),
    timeline: tl,
    measuredNotScored: notScored,
    coverage,
    limitations,
    media: { durationSec: media.durationSec, hasAudio: media.hasAudio, hasVideo: media.hasVideo, container: media.container },
    ...meta(cfg),
  };
}
