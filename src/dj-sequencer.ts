import type { AudioFeatureSource, TrackWithAudioFeatures } from "./audio-features.js";
import { cleanTrackUri } from "./spotify.js";

export type DjSetProfile =
  | "warmup_peak_cooldown"
  | "ramp_up"
  | "ramp_down"
  | "harmonic_flow";

export type HarmonicRelation =
  | "same_key"
  | "relative_mode"
  | "adjacent_key"
  | "diagonal_mix"
  | "energy_boost"
  | "moderate_shift"
  | "harmonic_clash"
  | "unknown";

export type BpmRatioMode = "direct" | "double_time" | "half_time" | "unknown";

export interface TransitionReport {
  camelot_relation: HarmonicRelation;
  harmonic_score: number;
  bpm_delta: number | null;
  bpm_ratio_mode: BpmRatioMode;
  bpm_score: number;
  energy_delta: number | null;
  transition_score: number;
}

export interface SequencedTrackEntry {
  position: number;
  uri: string;
  name: string;
  artists: string[];
  bpm: number | null;
  camelot: string | null;
  musical_key: string | null;
  energy: number | null;
  danceability: number | null;
  valence: number | null;
  source: AudioFeatureSource;
  analyzed: boolean;
  transition_from_prev: TransitionReport | null;
}

export interface DjSequenceOptions {
  profile?: DjSetProfile;
  startTrackUri?: string;
}

export interface DjSequenceSummary {
  avg_transition_score: number;
  avg_bpm_delta: number | null;
  harmonic_match_pct: number;
  min_bpm: number | null;
  max_bpm: number | null;
  bpm_range: string | null;
}

export interface DjSequenceResult {
  profile: DjSetProfile;
  total_tracks: number;
  analyzed_tracks: number;
  unanalyzed_tracks: number;
  ordered_uris: string[];
  tracks: SequencedTrackEntry[];
  summary: DjSequenceSummary;
}

const CAMELOT_REGEX = /^(1[0-2]|[1-9])([AB])$/;

const HARMONIC_MATCH_RELATIONS = new Set<HarmonicRelation>([
  "same_key",
  "relative_mode",
  "adjacent_key",
  "diagonal_mix",
  "energy_boost",
]);

function roundOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

function roundTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

function parseCamelot(code: string | null): { num: number; letter: "A" | "B" } | null {
  if (!code) return null;
  const match = code.trim().toUpperCase().match(CAMELOT_REGEX);
  if (!match) return null;
  return {
    num: Number(match[1]),
    letter: match[2] as "A" | "B",
  };
}

/**
 * Avalia compatibilidade harmônica na Camelot Wheel entre duas tonalidades.
 */
export function evaluateCamelotTransition(
  from: string | null,
  to: string | null
): { relation: HarmonicRelation; score: number } {
  const a = parseCamelot(from);
  const b = parseCamelot(to);
  if (!a || !b) {
    return { relation: "unknown", score: 50 };
  }

  const cwDiff = (b.num - a.num + 12) % 12;
  const ringDist = Math.min(cwDiff, 12 - cwDiff);

  if (ringDist === 0 && a.letter === b.letter) {
    return { relation: "same_key", score: 100 };
  }
  if (ringDist === 0 && a.letter !== b.letter) {
    return { relation: "relative_mode", score: 95 };
  }
  if (ringDist === 1 && a.letter === b.letter) {
    return { relation: "adjacent_key", score: 92 };
  }
  if (ringDist === 1 && a.letter !== b.letter) {
    return { relation: "diagonal_mix", score: 78 };
  }
  if (a.letter === b.letter && (cwDiff === 2 || cwDiff === 7)) {
    return { relation: "energy_boost", score: 72 };
  }
  if (ringDist <= 3) {
    return { relation: "moderate_shift", score: 45 };
  }
  return { relation: "harmonic_clash", score: 15 };
}

/**
 * Avalia suavidade da transição de andamento (BPM), suportando half-time e double-time.
 */
export function evaluateBpmTransition(
  bpmA: number | null,
  bpmB: number | null
): { delta: number | null; ratio_mode: BpmRatioMode; score: number } {
  if (bpmA === null || bpmB === null || bpmA <= 0 || bpmB <= 0) {
    return { delta: null, ratio_mode: "unknown", score: 55 };
  }

  const directDelta = Math.abs(bpmB - bpmA);
  const directScore = Math.max(0, Math.round(100 - Math.min(directDelta * 3.5, 95)));

  // Half-time (ex: 140 -> 70) e Double-time (ex: 65 -> 130) dentro da faixa musical padrão
  const inDjRange = bpmA >= 55 && bpmA <= 220 && bpmB >= 55 && bpmB <= 220;
  if (inDjRange) {
    const halfTimeDelta = Math.abs(bpmB * 2 - bpmA); // bpmB ≈ bpmA / 2
    const doubleTimeDelta = Math.abs(bpmB / 2 - bpmA); // bpmB ≈ bpmA * 2

    if (halfTimeDelta <= 8 && halfTimeDelta + 6 < directDelta && halfTimeDelta <= doubleTimeDelta) {
      return {
        delta: roundOneDecimal(halfTimeDelta),
        ratio_mode: "half_time",
        score: Math.max(0, Math.round(90 - halfTimeDelta * 3.5)),
      };
    }

    if (doubleTimeDelta <= 8 && doubleTimeDelta + 6 < directDelta) {
      return {
        delta: roundOneDecimal(doubleTimeDelta),
        ratio_mode: "double_time",
        score: Math.max(0, Math.round(90 - doubleTimeDelta * 3.5)),
      };
    }
  }

  return {
    delta: roundOneDecimal(directDelta),
    ratio_mode: "direct",
    score: directScore,
  };
}

/**
 * Curva de intensidade alvo (0..1) ao longo do set conforme o perfil selecionado.
 */
export function targetCurveIntensity(profile: DjSetProfile, progress: number): number {
  const p = Math.min(1, Math.max(0, progress));

  switch (profile) {
    case "warmup_peak_cooldown": {
      if (p <= 0.55) {
        return 0.15 + (p / 0.55) * (0.95 - 0.15);
      }
      if (p <= 0.78) {
        return 0.95 - ((p - 0.55) / (0.78 - 0.55)) * (0.95 - 0.9);
      }
      return 0.9 - ((p - 0.78) / (1 - 0.78)) * (0.9 - 0.25);
    }
    case "ramp_up":
      return 0.1 + p * 0.9;
    case "ramp_down":
      return 1.0 - p * 0.9;
    case "harmonic_flow":
    default:
      return 0.5;
  }
}

function computeTransitionReport(
  prev: TrackWithAudioFeatures,
  curr: TrackWithAudioFeatures
): TransitionReport {
  const camelotRes = evaluateCamelotTransition(prev.features.camelot, curr.features.camelot);
  const bpmRes = evaluateBpmTransition(prev.features.bpm, curr.features.bpm);

  const energyA = prev.features.energy;
  const energyB = curr.features.energy;
  const energyDelta =
    energyA !== null && energyB !== null ? roundTwoDecimals(energyB - energyA) : null;
  const energyStepScore =
    energyA !== null && energyB !== null ? Math.round(100 * (1 - Math.abs(energyB - energyA))) : 65;

  const transitionScore = Math.round(
    0.45 * camelotRes.score + 0.4 * bpmRes.score + 0.15 * energyStepScore
  );

  return {
    camelot_relation: camelotRes.relation,
    harmonic_score: camelotRes.score,
    bpm_delta: bpmRes.delta,
    bpm_ratio_mode: bpmRes.ratio_mode,
    bpm_score: bpmRes.score,
    energy_delta: energyDelta,
    transition_score: transitionScore,
  };
}

function isTrackAnalyzed(track: TrackWithAudioFeatures): boolean {
  return (
    track.features.bpm !== null ||
    track.features.camelot !== null ||
    track.features.energy !== null
  );
}

/**
 * Sequencia faixas em um DJ set harmônico combinando Camelot Wheel, BPM e curvas de energia.
 * Preserva 100% das faixas originais (faixas sem features ficam ao final na ordem original).
 */
export function sequenceDjSet(
  tracks: TrackWithAudioFeatures[],
  options: DjSequenceOptions = {}
): DjSequenceResult {
  const profile: DjSetProfile = options.profile ?? "warmup_peak_cooldown";
  const normalizedStartUri = options.startTrackUri ? cleanTrackUri(options.startTrackUri) : null;

  const analyzed: TrackWithAudioFeatures[] = [];
  const unanalyzed: TrackWithAudioFeatures[] = [];

  for (const track of tracks) {
    if (isTrackAnalyzed(track)) {
      analyzed.push(track);
    } else {
      unanalyzed.push(track);
    }
  }

  let orderedAnalyzed: TrackWithAudioFeatures[] = [];

  if (analyzed.length <= 1) {
    orderedAnalyzed = [...analyzed];
  } else {
    const bpms = analyzed
      .map((t) => t.features.bpm)
      .filter((v): v is number => v !== null && v > 0);
    const minBpm = bpms.length > 0 ? Math.min(...bpms) : null;
    const maxBpm = bpms.length > 0 ? Math.max(...bpms) : null;

    const intensities = analyzed.map((t) => {
      const e = t.features.energy;
      let normBpm: number | null = null;
      if (t.features.bpm !== null && minBpm !== null && maxBpm !== null) {
        normBpm = maxBpm === minBpm ? 0.5 : (t.features.bpm - minBpm) / (maxBpm - minBpm);
      }
      if (e !== null && normBpm !== null) {
        return 0.6 * e + 0.4 * normBpm;
      }
      return e ?? normBpm ?? 0.5;
    });

    // Pré-computa matriz de score de transição entre pares de faixas analisadas
    const n = analyzed.length;
    const pairScore: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i !== j) {
          pairScore[i][j] = computeTransitionReport(analyzed[i], analyzed[j]).transition_score;
        }
      }
    }

    const wTrans = profile === "harmonic_flow" ? 1.0 : 0.45;
    const wCurve = profile === "harmonic_flow" ? 0.0 : 0.55;

    const targets = Array.from({ length: n }, (_, pos) =>
      targetCurveIntensity(profile, n > 1 ? pos / (n - 1) : 0.5)
    );

    const curveFitScore = (trackIdx: number, pos: number): number =>
      100 * (1 - Math.abs(intensities[trackIdx] - targets[pos]));

    const evaluateSequenceObjective = (seq: number[]): number => {
      let transSum = 0;
      for (let pos = 1; pos < seq.length; pos++) {
        transSum += pairScore[seq[pos - 1]][seq[pos]];
      }
      if (wCurve === 0) {
        return transSum;
      }
      let curveSum = 0;
      for (let pos = 0; pos < seq.length; pos++) {
        curveSum += curveFitScore(seq[pos], pos);
      }
      const avgTrans = transSum / (seq.length - 1);
      const avgCurve = curveSum / seq.length;
      return (wTrans * avgTrans + wCurve * avgCurve) * seq.length;
    };

    const pinnedStartIdx = normalizedStartUri
      ? analyzed.findIndex((t) => cleanTrackUri(t.uri) === normalizedStartUri)
      : -1;

    // Seleção de sementes para construção gulosa multi-start
    let candidateSeeds: number[];
    if (pinnedStartIdx !== -1) {
      candidateSeeds = [pinnedStartIdx];
    } else {
      const sortedByTarget0 = Array.from({ length: n }, (_, idx) => idx).sort((a, b) => {
        const diffA = Math.abs(intensities[a] - targets[0]);
        const diffB = Math.abs(intensities[b] - targets[0]);
        return diffA - diffB;
      });
      if (n <= 12) {
        candidateSeeds = sortedByTarget0;
      } else {
        const step = Math.max(1, Math.floor(n / 10));
        const sampled = new Set<number>();
        for (let k = 0; k < sortedByTarget0.length && sampled.size < 10; k += step) {
          sampled.add(sortedByTarget0[k]);
        }
        sampled.add(sortedByTarget0[0]);
        candidateSeeds = Array.from(sampled);
      }
    }

    let bestOrder: number[] = [];
    let bestObjective = -Infinity;

    for (const seed of candidateSeeds) {
      const used = new Uint8Array(n);
      const seq: number[] = [seed];
      used[seed] = 1;

      for (let pos = 1; pos < n; pos++) {
        const prevIdx = seq[pos - 1];
        let bestNext = -1;
        let bestStepScore = -Infinity;

        for (let cand = 0; cand < n; cand++) {
          if (used[cand]) continue;
          const stepScore =
            wTrans * pairScore[prevIdx][cand] + wCurve * curveFitScore(cand, pos);
          if (stepScore > bestStepScore) {
            bestStepScore = stepScore;
            bestNext = cand;
          }
        }

        if (bestNext !== -1) {
          seq.push(bestNext);
          used[bestNext] = 1;
        }
      }

      const obj = evaluateSequenceObjective(seq);
      if (obj > bestObjective) {
        bestObjective = obj;
        bestOrder = seq;
      }
    }

    // Refinamento local por troca de pares (respeitando índice 0 se startTrackUri foi fixado)
    const minSwapIdx = pinnedStartIdx !== -1 ? 1 : 0;
    const maxWindow = n <= 120 ? n : 24;
    let improved = true;
    let passes = 0;

    while (improved && passes < 20) {
      improved = false;
      passes++;

      for (let i = minSwapIdx; i < n - 1; i++) {
        const limitJ = Math.min(n, i + maxWindow);
        for (let j = i + 1; j < limitJ; j++) {
          const tmp = bestOrder[i];
          bestOrder[i] = bestOrder[j];
          bestOrder[j] = tmp;

          const newObj = evaluateSequenceObjective(bestOrder);
          if (newObj > bestObjective + 1e-6) {
            bestObjective = newObj;
            improved = true;
          } else {
            bestOrder[j] = bestOrder[i];
            bestOrder[i] = tmp;
          }
        }
      }
    }

    orderedAnalyzed = bestOrder.map((idx) => analyzed[idx]);
  }

  const finalTracks = [...orderedAnalyzed, ...unanalyzed];
  const entries: SequencedTrackEntry[] = [];

  let transitionSum = 0;
  let transitionCount = 0;
  let bpmDeltaSum = 0;
  let bpmDeltaCount = 0;
  let harmonicKnownCount = 0;
  let harmonicMatchCount = 0;

  for (let i = 0; i < finalTracks.length; i++) {
    const track = finalTracks[i];
    const analyzedFlag = isTrackAnalyzed(track);
    let transitionFromPrev: TransitionReport | null = null;

    if (i > 0 && analyzedFlag && isTrackAnalyzed(finalTracks[i - 1])) {
      transitionFromPrev = computeTransitionReport(finalTracks[i - 1], track);
      transitionSum += transitionFromPrev.transition_score;
      transitionCount++;

      if (transitionFromPrev.bpm_delta !== null) {
        bpmDeltaSum += transitionFromPrev.bpm_delta;
        bpmDeltaCount++;
      }

      if (transitionFromPrev.camelot_relation !== "unknown") {
        harmonicKnownCount++;
        if (HARMONIC_MATCH_RELATIONS.has(transitionFromPrev.camelot_relation)) {
          harmonicMatchCount++;
        }
      }
    }

    entries.push({
      position: i + 1,
      uri: track.uri,
      name: track.name,
      artists: track.artists,
      bpm: track.features.bpm,
      camelot: track.features.camelot,
      musical_key: track.features.musical_key,
      energy: track.features.energy,
      danceability: track.features.danceability,
      valence: track.features.valence,
      source: track.features.source,
      analyzed: analyzedFlag,
      transition_from_prev: transitionFromPrev,
    });
  }

  const validBpms = entries
    .map((t) => t.bpm)
    .filter((v): v is number => v !== null && v > 0);
  const minBpm = validBpms.length > 0 ? Math.min(...validBpms) : null;
  const maxBpm = validBpms.length > 0 ? Math.max(...validBpms) : null;

  return {
    profile,
    total_tracks: entries.length,
    analyzed_tracks: orderedAnalyzed.length,
    unanalyzed_tracks: unanalyzed.length,
    ordered_uris: entries.map((e) => e.uri),
    tracks: entries,
    summary: {
      avg_transition_score:
        transitionCount > 0 ? roundOneDecimal(transitionSum / transitionCount) : 0,
      avg_bpm_delta: bpmDeltaCount > 0 ? roundOneDecimal(bpmDeltaSum / bpmDeltaCount) : null,
      harmonic_match_pct:
        harmonicKnownCount > 0
          ? roundOneDecimal((harmonicMatchCount / harmonicKnownCount) * 100)
          : 0,
      min_bpm: minBpm,
      max_bpm: maxBpm,
      bpm_range:
        minBpm !== null && maxBpm !== null ? `${minBpm.toFixed(1)} - ${maxBpm.toFixed(1)} BPM` : null,
    },
  };
}
