import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  AudioFeaturesClient,
  cleanTrackTitleForSearch,
  pitchClassToCamelot,
} from "../src/audio-features.js";
import type { SpotifyTrack } from "../src/spotify.js";

describe("AudioFeatures: Camelot Mapping & Title Normalization", () => {
  it("should map all 24 valid (key, mode) pairs to Camelot Wheel and musical keys", () => {
    const expectedMajor: Array<[number, string, string]> = [
      [0, "8B", "C"],
      [1, "3B", "Db"],
      [2, "10B", "D"],
      [3, "5B", "Eb"],
      [4, "12B", "E"],
      [5, "7B", "F"],
      [6, "2B", "F#"],
      [7, "9B", "G"],
      [8, "4B", "Ab"],
      [9, "11B", "A"],
      [10, "6B", "Bb"],
      [11, "1B", "B"],
    ];

    const expectedMinor: Array<[number, string, string]> = [
      [0, "5A", "Cm"],
      [1, "12A", "C#m"],
      [2, "7A", "Dm"],
      [3, "2A", "Ebm"],
      [4, "9A", "Em"],
      [5, "4A", "Fm"],
      [6, "11A", "F#m"],
      [7, "6A", "Gm"],
      [8, "1A", "Abm"],
      [9, "8A", "Am"],
      [10, "3A", "Bbm"],
      [11, "10A", "Bm"],
    ];

    for (const [key, camelot, musical_key] of expectedMajor) {
      assert.deepEqual(pitchClassToCamelot(key, 1), { camelot, musical_key });
    }
    for (const [key, camelot, musical_key] of expectedMinor) {
      assert.deepEqual(pitchClassToCamelot(key, 0), { camelot, musical_key });
    }
  });

  it("should return nulls for invalid, negative, or missing pitch class/mode", () => {
    assert.deepEqual(pitchClassToCamelot(-1, 1), { camelot: null, musical_key: null });
    assert.deepEqual(pitchClassToCamelot(12, 0), { camelot: null, musical_key: null });
    assert.deepEqual(pitchClassToCamelot(null, 1), { camelot: null, musical_key: null });
    assert.deepEqual(pitchClassToCamelot(5, null), { camelot: null, musical_key: null });
    assert.deepEqual(pitchClassToCamelot(5, 2), { camelot: null, musical_key: null });
    assert.deepEqual(pitchClassToCamelot(4.5, 1), { camelot: null, musical_key: null });
  });

  it("should strip remaster and feature annotations from titles for Deezer queries", () => {
    assert.equal(
      cleanTrackTitleForSearch("Bohemian Rhapsody - Remastered 2011"),
      "Bohemian Rhapsody"
    );
    assert.equal(cleanTrackTitleForSearch("Heroes (2017 Remaster)"), "Heroes");
    assert.equal(cleanTrackTitleForSearch("One More Time (feat. Romanthony)"), "One More Time");
    assert.equal(cleanTrackTitleForSearch("Starlight [Radio Edit]"), "Starlight [Radio Edit]");
  });
});

describe("AudioFeaturesClient: ReccoBeats, Deezer Fallbacks, Caching & Resilience", () => {
  let tmpDir: string;
  let cacheFile: string;
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-audio-test-"));
    cacheFile = path.join(tmpDir, "audio-cache.json");
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("should chunk ReccoBeats requests into batches of 40 IDs and map features accurately", async () => {
    const tracks: SpotifyTrack[] = Array.from({ length: 45 }, (_, idx) => ({
      uri: `spotify:track:trk${idx}`,
      name: `Track ${idx}`,
      artists: [`Artist ${idx}`],
    }));

    const reccoBatchSizes: number[] = [];

    globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      if (url.hostname === "api.reccobeats.com") {
        const ids = url.searchParams.getAll("ids");
        reccoBatchSizes.push(ids.length);
        return new Response(
          JSON.stringify({
            content: ids.map((id, i) => ({
              href: `https://open.spotify.com/track/${id}`,
              tempo: i === 0 ? 0 : 124.56,
              key: i === 0 ? -1 : 9,
              mode: 0,
              energy: 0.82,
              danceability: 0.74,
              valence: 0.51,
              acousticness: 0.08,
              loudness: -5.4,
            })),
          }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    const client = new AudioFeaturesClient({
      cacheFile,
      enableDeezerFallback: false,
      maxRetries: 1,
    });

    const result = await client.getFeaturesForTracks(tracks);

    assert.deepEqual(reccoBatchSizes, [40, 5]);
    assert.equal(result.tracks.length, 45);
    assert.equal(result.tracks[0].features.bpm, null);
    assert.equal(result.tracks[0].features.camelot, null);
    assert.equal(result.tracks[0].features.energy, 0.82);

    assert.equal(result.tracks[1].features.bpm, 124.6);
    assert.equal(result.tracks[1].features.camelot, "8A");
    assert.equal(result.tracks[1].features.musical_key, "Am");
    assert.equal(result.tracks[1].features.source, "reccobeats");
    assert.equal(result.stats.with_bpm, 43); // index 0 in batch 1 and index 40 in batch 2 had tempo=0
    assert.equal(result.stats.with_camelot, 43);
  });

  it("should fall back to Deezer ISRC and Deezer Search when ReccoBeats misses tracks", async () => {
    const tracks: SpotifyTrack[] = [
      {
        uri: "spotify:track:reccoHit",
        name: "Blinding Lights",
        artists: ["The Weeknd"],
        isrc: "USUG11904206",
      },
      {
        uri: "spotify:track:deezerIsrcHit",
        name: "Never Gonna Give You Up",
        artists: ["Rick Astley"],
        isrc: "GBARL0600786",
      },
      {
        uri: "spotify:track:deezerSearchHit",
        name: "Midnight City - Remastered 2021",
        artists: ["M83"],
      },
      {
        uri: "spotify:track:allMiss",
        name: "Unknown Experimental Noise",
        artists: ["Nobody"],
      },
    ];

    globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
      const urlStr = typeof input === "string" ? input : input.toString();

      if (urlStr.includes("api.reccobeats.com/v1/audio-features")) {
        return new Response(
          JSON.stringify({
            content: [
              {
                href: "https://open.spotify.com/track/reccoHit",
                tempo: 171.0,
                key: 1,
                mode: 1,
                energy: 0.73,
              },
            ],
          }),
          { status: 200 }
        );
      }

      if (urlStr.includes("api.deezer.com/track/isrc:GBARL0600786")) {
        return new Response(
          JSON.stringify({ id: 14408104, bpm: 113.34, gain: -10.9 }),
          { status: 200 }
        );
      }

      if (urlStr.includes("api.deezer.com/search/track")) {
        if (urlStr.includes("Midnight%20City") && !urlStr.includes("Remastered")) {
          return new Response(JSON.stringify({ data: [{ id: 999111 }] }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: { message: "No result", code: 800 } }), {
          status: 200,
        });
      }

      if (urlStr.includes("api.deezer.com/track/999111")) {
        return new Response(JSON.stringify({ id: 999111, bpm: 105.0, gain: -6.2 }), {
          status: 200,
        });
      }

      return new Response(JSON.stringify({ error: { message: "Not found" } }), { status: 200 });
    };

    const client = new AudioFeaturesClient({ cacheFile, maxRetries: 1 });
    const result = await client.getFeaturesForTracks(tracks);

    assert.equal(result.tracks[0].features.source, "reccobeats");
    assert.equal(result.tracks[0].features.bpm, 171);
    assert.equal(result.tracks[0].features.camelot, "3B");

    assert.equal(result.tracks[1].features.source, "deezer_isrc");
    assert.equal(result.tracks[1].features.bpm, 113.3);
    assert.equal(result.tracks[1].features.loudness, -10.9);
    assert.equal(result.tracks[1].features.camelot, null);

    assert.equal(result.tracks[2].features.source, "deezer_search");
    assert.equal(result.tracks[2].features.bpm, 105);

    assert.equal(result.tracks[3].features.source, "none");
    assert.equal(result.tracks[3].features.bpm, null);

    assert.equal(result.stats.total_tracks, 4);
    assert.equal(result.stats.with_bpm, 3);
    assert.equal(result.stats.with_camelot, 1);
    assert.equal(result.stats.missing_all, 1);
    assert.equal(result.stats.coverage_pct, 75);
  });

  it("should ignore Deezer bpm=0 and use disk cache on subsequent calls unless forceRefresh=true", async () => {
    const tracks: SpotifyTrack[] = [
      {
        uri: "spotify:track:cached1",
        name: "Strobe",
        artists: ["deadmau5"],
        isrc: "USUS10900123",
      },
    ];

    let fetchCount = 0;
    let bpmValue = 128;

    globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
      fetchCount++;
      const urlStr = typeof input === "string" ? input : input.toString();

      if (urlStr.includes("api.reccobeats.com")) {
        return new Response(
          JSON.stringify({
            content: [
              {
                href: "https://open.spotify.com/track/cached1",
                tempo: bpmValue,
                key: 11,
                mode: 1,
                energy: 0.77,
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ bpm: 0 }), { status: 200 });
    };

    const client = new AudioFeaturesClient({ cacheFile, maxRetries: 1 });

    // 1st call populates disk cache
    const first = await client.getFeaturesForTracks(tracks);
    assert.equal(fetchCount, 1);
    assert.equal(first.tracks[0].features.bpm, 128);
    assert.equal(first.tracks[0].features.camelot, "1B");
    assert.equal(first.stats.sources.cache_hits, 0);
    assert.ok(fs.existsSync(cacheFile));

    // 2nd call hits disk cache with zero fetch requests
    const second = await client.getFeaturesForTracks(tracks);
    assert.equal(fetchCount, 1);
    assert.equal(second.tracks[0].features.bpm, 128);
    assert.equal(second.tracks[0].features.cached, true);
    assert.equal(second.stats.sources.cache_hits, 1);

    // 3rd call with forceRefresh=true bypasses cache
    bpmValue = 128.5;
    const third = await client.getFeaturesForTracks(tracks, { forceRefresh: true });
    assert.equal(fetchCount, 2);
    assert.equal(third.tracks[0].features.bpm, 128.5);
    assert.equal(third.tracks[0].features.cached, false);
  });

  it("should retry 429 responses and degrade gracefully when ReccoBeats returns 500 or rejects", async () => {
    const tracks: SpotifyTrack[] = [
      {
        uri: "spotify:track:resilient1",
        name: "Take On Me",
        artists: ["a-ha"],
        isrc: "USWB19901234",
      },
    ];

    let reccoCalls = 0;

    globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
      const urlStr = typeof input === "string" ? input : input.toString();

      if (urlStr.includes("api.reccobeats.com")) {
        reccoCalls++;
        if (reccoCalls === 1) {
          return new Response("Rate Limited", {
            status: 429,
            headers: { "Retry-After": "0" },
          });
        }
        return new Response("Internal Server Error", { status: 500 });
      }

      if (urlStr.includes("api.deezer.com/track/isrc:USWB19901234")) {
        return new Response(JSON.stringify({ id: 777, bpm: 169 }), { status: 200 });
      }

      return new Response("Not Found", { status: 404 });
    };

    const client = new AudioFeaturesClient({ cacheFile, maxRetries: 1 });
    const result = await client.getFeaturesForTracks(tracks);

    assert.equal(reccoCalls, 2);
    assert.equal(result.tracks[0].features.source, "deezer_isrc");
    assert.equal(result.tracks[0].features.bpm, 169);
  });

  it("should handle ReccoBeats network rejections and reject Deezer bpm=0 gracefully", async () => {
    const tracks: SpotifyTrack[] = [
      {
        uri: "spotify:track:netErr1",
        name: "Silent Track",
        artists: ["Ghost"],
        isrc: "XX0000000001",
      },
    ];

    globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
      const urlStr = typeof input === "string" ? input : input.toString();
      if (urlStr.includes("api.reccobeats.com")) {
        throw new Error("Simulated network error");
      }
      if (urlStr.includes("api.deezer.com/track/isrc:XX0000000001")) {
        return new Response(JSON.stringify({ id: 1, bpm: 0 }), { status: 200 });
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    };

    const client = new AudioFeaturesClient({ cacheFile, maxRetries: 0 });
    const result = await client.getFeaturesForTracks(tracks);

    assert.equal(result.tracks[0].features.source, "none");
    assert.equal(result.tracks[0].features.bpm, null);
    assert.equal(result.stats.missing_all, 1);
  });
});
