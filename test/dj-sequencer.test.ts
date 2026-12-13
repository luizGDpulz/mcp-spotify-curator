import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { TrackWithAudioFeatures } from "../src/audio-features.js";
import {
  evaluateBpmTransition,
  evaluateCamelotTransition,
  sequenceDjSet,
  targetCurveIntensity,
} from "../src/dj-sequencer.js";

function makeTrack(
  id: string,
  bpm: number | null,
  camelot: string | null,
  energy: number | null
): TrackWithAudioFeatures {
  return {
    uri: `spotify:track:${id}`,
    name: `Track ${id}`,
    artists: [`Artist ${id}`],
    features: {
      source: bpm !== null || camelot !== null || energy !== null ? "reccobeats" : "none",
      bpm,
      key: null,
      mode: null,
      camelot,
      musical_key: null,
      energy,
      danceability: null,
      valence: null,
      acousticness: null,
      instrumentalness: null,
      liveness: null,
      speechiness: null,
      loudness: null,
    },
  };
}

describe("DJ Sequencer: Camelot & BPM Transition Scoring", () => {
  it("should evaluate all Camelot Wheel relationships including 12<->1 wrap-around", () => {
    assert.deepEqual(evaluateCamelotTransition("8A", "8A"), {
      relation: "same_key",
      score: 100,
    });
    assert.deepEqual(evaluateCamelotTransition("8A", "8B"), {
      relation: "relative_mode",
      score: 95,
    });
    assert.deepEqual(evaluateCamelotTransition("12A", "1A"), {
      relation: "adjacent_key",
      score: 92,
    });
    assert.deepEqual(evaluateCamelotTransition("1B", "12B"), {
      relation: "adjacent_key",
      score: 92,
    });
    assert.deepEqual(evaluateCamelotTransition("8A", "9B"), {
      relation: "diagonal_mix",
      score: 78,
    });
    assert.deepEqual(evaluateCamelotTransition("8A", "10A"), {
      relation: "energy_boost",
      score: 72,
    });
    assert.deepEqual(evaluateCamelotTransition("8A", "3A"), {
      relation: "energy_boost",
      score: 72,
    });
    assert.deepEqual(evaluateCamelotTransition("8A", "6A"), {
      relation: "moderate_shift",
      score: 45,
    });
    assert.deepEqual(evaluateCamelotTransition("8A", "2A"), {
      relation: "harmonic_clash",
      score: 15,
    });
    assert.deepEqual(evaluateCamelotTransition(null, "8A"), {
      relation: "unknown",
      score: 50,
    });
  });

  it("should evaluate direct, half-time, double-time, and unknown BPM transitions", () => {
    const direct = evaluateBpmTransition(124, 126);
    assert.equal(direct.ratio_mode, "direct");
    assert.equal(direct.delta, 2);
    assert.ok(direct.score >= 90);

    const halfTime = evaluateBpmTransition(140, 70);
    assert.equal(halfTime.ratio_mode, "half_time");
    assert.equal(halfTime.delta, 0);
    assert.equal(halfTime.score, 90);

    const doubleTime = evaluateBpmTransition(65, 130);
    assert.equal(doubleTime.ratio_mode, "double_time");
    assert.equal(doubleTime.delta, 0);
    assert.equal(doubleTime.score, 90);

    const unknown = evaluateBpmTransition(null, 120);
    assert.equal(unknown.ratio_mode, "unknown");
    assert.equal(unknown.delta, null);
  });

  it("should shape energy curves properly for each DJ profile", () => {
    assert.ok(targetCurveIntensity("ramp_up", 0) < targetCurveIntensity("ramp_up", 1));
    assert.ok(targetCurveIntensity("ramp_down", 0) > targetCurveIntensity("ramp_down", 1));

    const warmup = targetCurveIntensity("warmup_peak_cooldown", 0);
    const peak = targetCurveIntensity("warmup_peak_cooldown", 0.55);
    const cooldown = targetCurveIntensity("warmup_peak_cooldown", 1);
    assert.ok(peak > warmup && peak > cooldown);
    assert.equal(targetCurveIntensity("harmonic_flow", 0.25), 0.5);
  });
});

describe("DJ Sequencer: Set Ordering, Profiles, Pinning & Unanalyzed Preservation", () => {
  const samplePool: TrackWithAudioFeatures[] = [
    makeTrack("peak_high", 136, "9A", 0.94),
    makeTrack("warmup_low", 98, "8A", 0.24),
    makeTrack("mid_rise", 122, "8B", 0.62),
    makeTrack("build_high", 128, "9B", 0.78),
    makeTrack("cooldown_chill", 104, "7A", 0.35),
    makeTrack("groove_mid", 116, "7B", 0.52),
  ];

  it("should ascend in intensity/BPM for ramp_up and descend for ramp_down", () => {
    const up = sequenceDjSet(samplePool, { profile: "ramp_up" });
    assert.equal(up.total_tracks, 6);
    assert.equal(up.analyzed_tracks, 6);
    assert.ok((up.tracks[0].bpm ?? 0) < (up.tracks[up.tracks.length - 1].bpm ?? 0));
    assert.ok((up.tracks[0].energy ?? 0) < (up.tracks[up.tracks.length - 1].energy ?? 0));

    const down = sequenceDjSet(samplePool, { profile: "ramp_down" });
    assert.ok((down.tracks[0].bpm ?? 0) > (down.tracks[down.tracks.length - 1].bpm ?? 0));
    assert.ok((down.tracks[0].energy ?? 0) > (down.tracks[down.tracks.length - 1].energy ?? 0));
  });

  it("should peak near the middle-late section and cool down at the end for warmup_peak_cooldown", () => {
    const set = sequenceDjSet(samplePool, { profile: "warmup_peak_cooldown" });
    const energies = set.tracks.map((t) => t.energy ?? 0);
    const maxEnergy = Math.max(...energies);
    const peakIdx = energies.indexOf(maxEnergy);

    assert.ok(peakIdx > 0 && peakIdx < energies.length - 1);
    assert.ok(energies[energies.length - 1] < maxEnergy);
    assert.ok(energies[0] < maxEnergy);
    assert.ok(set.summary.bpm_range?.includes("98.0 - 136.0 BPM"));
  });

  it("should maximize harmonic compatibility in harmonic_flow profile", () => {
    const harmonicPool = [
      makeTrack("h1", 124, "8A", 0.7),
      makeTrack("h2", 126, "2A", 0.7), // clash with 8A, adjacent to 1A/3A
      makeTrack("h3", 125, "9A", 0.7),
      makeTrack("h4", 124, "8B", 0.7),
      makeTrack("h5", 125, "10A", 0.7),
    ];

    const flow = sequenceDjSet(harmonicPool, {
      profile: "harmonic_flow",
      startTrackUri: "h4", // raw ID pinning test
    });

    assert.equal(flow.tracks[0].uri, "spotify:track:h4");
    assert.ok(flow.summary.avg_transition_score >= 70);
    assert.ok(flow.summary.harmonic_match_pct >= 50);
  });

  it("should preserve 100% of tracks and place unanalyzed tracks at the end in original order", () => {
    const withUnanalyzed = [
      makeTrack("missing_1", null, null, null),
      makeTrack("a_high", 130, "9A", 0.9),
      makeTrack("missing_2", null, null, null),
      makeTrack("a_low", 100, "8A", 0.25),
    ];

    const res = sequenceDjSet(withUnanalyzed, { profile: "ramp_up" });

    assert.equal(res.total_tracks, 4);
    assert.equal(res.analyzed_tracks, 2);
    assert.equal(res.unanalyzed_tracks, 2);
    assert.deepEqual(res.ordered_uris, [
      "spotify:track:a_low",
      "spotify:track:a_high",
      "spotify:track:missing_1",
      "spotify:track:missing_2",
    ]);
    assert.equal(res.tracks[2].analyzed, false);
    assert.equal(res.tracks[2].transition_from_prev, null);
    assert.equal(res.tracks[3].analyzed, false);
    assert.equal(res.tracks[3].transition_from_prev, null);
  });

  it("should handle empty and single-track playlists cleanly", () => {
    const empty = sequenceDjSet([]);
    assert.equal(empty.total_tracks, 0);
    assert.deepEqual(empty.ordered_uris, []);
    assert.equal(empty.summary.avg_transition_score, 0);
    assert.equal(empty.summary.bpm_range, null);

    const single = sequenceDjSet([makeTrack("only", 120, "8A", 0.6)]);
    assert.equal(single.total_tracks, 1);
    assert.equal(single.tracks[0].position, 1);
    assert.equal(single.summary.min_bpm, 120);
  });
});
