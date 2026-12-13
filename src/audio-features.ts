import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { extractTrackId, type SpotifyTrack } from "./spotify.js";

export type AudioFeatureSource = "reccobeats" | "deezer_isrc" | "deezer_search" | "none";

export interface TrackAudioFeatures {
  source: AudioFeatureSource;
  bpm: number | null;
  key: number | null;
  mode: number | null;
  camelot: string | null;
  musical_key: string | null;
  energy: number | null;
  danceability: number | null;
  valence: number | null;
  acousticness: number | null;
  instrumentalness: number | null;
  liveness: number | null;
  speechiness: number | null;
  loudness: number | null;
  cached?: boolean;
  updated_at?: string;
}

export type TrackWithAudioFeatures = SpotifyTrack & {
  features: TrackAudioFeatures;
};

export interface AudioFeaturesBatchStats {
  total_tracks: number;
  with_bpm: number;
  with_camelot: number;
  with_energy: number;
  missing_all: number;
  coverage_pct: number;
  sources: Record<AudioFeatureSource, number> & { cache_hits: number };
}

export interface AudioFeaturesBatchResult {
  tracks: TrackWithAudioFeatures[];
  stats: AudioFeaturesBatchStats;
}

export interface AudioFeaturesClientConfig {
  cacheFile?: string;
  maxRetries?: number;
  requestTimeoutMs?: number;
  enableDeezerFallback?: boolean;
  deezerConcurrency?: number;
}

interface DiskCachePayload {
  version: number;
  entries: Record<string, TrackAudioFeatures>;
}

interface ReccoBeatsFeatureItem {
  id?: string;
  href?: string;
  isrc?: string;
  tempo?: number | null;
  key?: number | null;
  mode?: number | null;
  energy?: number | null;
  danceability?: number | null;
  valence?: number | null;
  acousticness?: number | null;
  instrumentalness?: number | null;
  liveness?: number | null;
  speechiness?: number | null;
  loudness?: number | null;
}

interface DeezerTrackResponse {
  id?: number;
  bpm?: number;
  gain?: number;
  error?: { message?: string; code?: number };
}

const MAJOR_CAMELOT_MAP: Record<number, readonly [string, string]> = {
  0: ["8B", "C"],
  1: ["3B", "Db"],
  2: ["10B", "D"],
  3: ["5B", "Eb"],
  4: ["12B", "E"],
  5: ["7B", "F"],
  6: ["2B", "F#"],
  7: ["9B", "G"],
  8: ["4B", "Ab"],
  9: ["11B", "A"],
  10: ["6B", "Bb"],
  11: ["1B", "B"],
};

const MINOR_CAMELOT_MAP: Record<number, readonly [string, string]> = {
  0: ["5A", "Cm"],
  1: ["12A", "C#m"],
  2: ["7A", "Dm"],
  3: ["2A", "Ebm"],
  4: ["9A", "Em"],
  5: ["4A", "Fm"],
  6: ["11A", "F#m"],
  7: ["6A", "Gm"],
  8: ["1A", "Abm"],
  9: ["8A", "Am"],
  10: ["3A", "Bbm"],
  11: ["10A", "Bm"],
};

/**
 * Converte Pitch Class (0-11) e Mode (0=menor, 1=maior) para Camelot Wheel e notação musical.
 */
export function pitchClassToCamelot(
  key: number | null | undefined,
  mode: number | null | undefined
): { camelot: string | null; musical_key: string | null } {
  if (
    key === null ||
    key === undefined ||
    !Number.isInteger(key) ||
    key < 0 ||
    key > 11 ||
    (mode !== 0 && mode !== 1)
  ) {
    return { camelot: null, musical_key: null };
  }

  const pair = mode === 1 ? MAJOR_CAMELOT_MAP[key] : MINOR_CAMELOT_MAP[key];
  if (!pair) {
    return { camelot: null, musical_key: null };
  }

  return { camelot: pair[0], musical_key: pair[1] };
}

/**
 * Remove sufixos de remasterização e colaborações para melhorar busca no Deezer.
 */
export function cleanTrackTitleForSearch(name: string): string {
  const cleaned = name
    .replace(
      /\s*[-–—]\s*((\d{4}\s+)?remaster(ed)?(\s+\d{4})?|mono|stereo|single version|album version|radio edit|live.*)$/i,
      ""
    )
    .replace(
      /\s*\(((\d{4}\s+)?remaster(ed)?(\s+\d{4})?|feat\..*|ft\..*|with\s+.*)\)/gi,
      ""
    )
    .replace(/\s*\[((\d{4}\s+)?remaster(ed)?(\s+\d{4})?|feat\..*|ft\..*)\]/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  return cleaned || name.trim();
}

function roundOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

function toFiniteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function emptyFeatures(): TrackAudioFeatures {
  return {
    source: "none",
    bpm: null,
    key: null,
    mode: null,
    camelot: null,
    musical_key: null,
    energy: null,
    danceability: null,
    valence: null,
    acousticness: null,
    instrumentalness: null,
    liveness: null,
    speechiness: null,
    loudness: null,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class AudioFeaturesClient {
  private cacheFile: string;
  private maxRetries: number;
  private requestTimeoutMs: number;
  private enableDeezerFallback: boolean;
  private deezerConcurrency: number;

  constructor(config: AudioFeaturesClientConfig = {}) {
    this.cacheFile =
      config.cacheFile ||
      process.env.SPOTIFY_AUDIO_CACHE_FILE ||
      path.join(os.homedir(), ".cache", "mcp-spotify-curator", "audio-features-cache.json");
    this.maxRetries = config.maxRetries ?? 2;
    this.requestTimeoutMs = config.requestTimeoutMs ?? 10000;
    this.enableDeezerFallback = config.enableDeezerFallback ?? true;
    this.deezerConcurrency = Math.max(1, config.deezerConcurrency ?? 4);
  }

  private loadDiskCache(): Record<string, TrackAudioFeatures> {
    try {
      if (!fs.existsSync(this.cacheFile)) {
        return {};
      }
      const raw = JSON.parse(fs.readFileSync(this.cacheFile, "utf-8")) as Partial<DiskCachePayload>;
      if (raw && typeof raw.entries === "object" && raw.entries !== null) {
        return raw.entries;
      }
      return {};
    } catch {
      return {};
    }
  }

  private saveDiskCache(entries: Record<string, TrackAudioFeatures>): void {
    try {
      fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true });
      const payload: DiskCachePayload = {
        version: 1,
        entries,
      };
      fs.writeFileSync(this.cacheFile, JSON.stringify(payload, null, 2), "utf-8");
    } catch {
      // Falha de I/O em cache nunca deve abortar a operação principal
    }
  }

  private async fetchJsonWithRetry<T>(
    url: string,
    headers: Record<string, string> = { Accept: "application/json" }
  ): Promise<T | null> {
    let attempt = 0;

    while (true) {
      const response = await fetch(url, {
        headers,
        signal:
          this.requestTimeoutMs > 0 ? AbortSignal.timeout(this.requestTimeoutMs) : undefined,
      });

      if (
        (response.status === 429 ||
          response.status === 502 ||
          response.status === 503 ||
          response.status === 504) &&
        attempt < this.maxRetries
      ) {
        attempt++;
        const retryAfter = response.headers.get("retry-after");
        let waitMs = Math.min(500 * Math.pow(2, attempt - 1), 5000);
        if (retryAfter !== null) {
          const parsedSeconds = Number(retryAfter);
          if (!Number.isNaN(parsedSeconds) && parsedSeconds >= 0) {
            waitMs = Math.min(parsedSeconds * 1000, 15000);
          }
        }
        await sleep(waitMs);
        continue;
      }

      if (!response.ok) {
        return null;
      }

      const text = await response.text();
      if (!text) {
        return null;
      }
      return JSON.parse(text) as T;
    }
  }

  private async fetchReccoBeatsBatch(
    batchIds: string[],
    tracksById: Map<string, SpotifyTrack>,
    resolvedByKey: Map<string, TrackAudioFeatures>
  ): Promise<void> {
    if (batchIds.length === 0) return;

    const params = new URLSearchParams();
    for (const id of batchIds) {
      params.append("ids", id);
    }

    try {
      const data = await this.fetchJsonWithRetry<{ content?: ReccoBeatsFeatureItem[] }>(
        `https://api.reccobeats.com/v1/audio-features?${params.toString()}`
      );

      if (!data?.content || !Array.isArray(data.content)) {
        return;
      }

      // Mapa auxiliar por ISRC caso o href não traga o Spotify Track ID
      const idByIsrc = new Map<string, string>();
      for (const id of batchIds) {
        const track = tracksById.get(id);
        if (track?.isrc) {
          idByIsrc.set(track.isrc.toUpperCase(), id);
        }
      }

      const nowIso = new Date().toISOString();

      for (const item of data.content) {
        let matchedId: string | null = null;
        if (item.href) {
          const hrefMatch = item.href.match(/track\/([a-zA-Z0-9_]+)/);
          if (hrefMatch && tracksById.has(hrefMatch[1])) {
            matchedId = hrefMatch[1];
          }
        }
        if (!matchedId && item.isrc) {
          matchedId = idByIsrc.get(item.isrc.toUpperCase()) ?? null;
        }
        if (!matchedId) {
          continue;
        }

        const rawKey = toFiniteOrNull(item.key);
        const rawMode = toFiniteOrNull(item.mode);
        const validKey = rawKey !== null && Number.isInteger(rawKey) && rawKey >= 0 && rawKey <= 11
          ? rawKey
          : null;
        const validMode = rawMode === 0 || rawMode === 1 ? rawMode : null;
        const { camelot, musical_key } = pitchClassToCamelot(validKey, validMode);
        const rawTempo = toFiniteOrNull(item.tempo);
        const bpm = rawTempo !== null && rawTempo > 0 ? roundOneDecimal(rawTempo) : null;

        resolvedByKey.set(matchedId, {
          source: "reccobeats",
          bpm,
          key: validKey,
          mode: validMode,
          camelot,
          musical_key,
          energy: toFiniteOrNull(item.energy),
          danceability: toFiniteOrNull(item.danceability),
          valence: toFiniteOrNull(item.valence),
          acousticness: toFiniteOrNull(item.acousticness),
          instrumentalness: toFiniteOrNull(item.instrumentalness),
          liveness: toFiniteOrNull(item.liveness),
          speechiness: toFiniteOrNull(item.speechiness),
          loudness: toFiniteOrNull(item.loudness),
          cached: false,
          updated_at: nowIso,
        });
      }
    } catch {
      // Silencioso: falhas transitórias permitem que o fallback Deezer assuma
    }
  }

  private async fetchDeezerFallbackForTrack(
    track: SpotifyTrack
  ): Promise<{ bpm: number; loudness: number | null; source: "deezer_isrc" | "deezer_search" } | null> {
    try {
      // 1. Tenta lookup direto por ISRC
      if (track.isrc) {
        const byIsrc = await this.fetchJsonWithRetry<DeezerTrackResponse>(
          `https://api.deezer.com/track/isrc:${encodeURIComponent(track.isrc)}`
        );
        if (
          byIsrc &&
          !byIsrc.error &&
          typeof byIsrc.bpm === "number" &&
          Number.isFinite(byIsrc.bpm) &&
          byIsrc.bpm > 0
        ) {
          return {
            bpm: roundOneDecimal(byIsrc.bpm),
            loudness: toFiniteOrNull(byIsrc.gain),
            source: "deezer_isrc",
          };
        }
      }

      // 2. Fallback por busca artista + título limpo
      const cleanTitle = cleanTrackTitleForSearch(track.name);
      if (!cleanTitle) {
        return null;
      }

      const primaryArtist = (track.artists[0] || "").trim();
      const query = primaryArtist
        ? `artist:"${primaryArtist}" track:"${cleanTitle}"`
        : `track:"${cleanTitle}"`;

      const searchData = await this.fetchJsonWithRetry<{
        data?: Array<{ id?: number }>;
        error?: { message?: string };
      }>(`https://api.deezer.com/search/track?q=${encodeURIComponent(query)}&limit=1`);

      const matchedId = !searchData?.error ? searchData?.data?.[0]?.id : undefined;
      if (!matchedId) {
        return null;
      }

      const fullTrack = await this.fetchJsonWithRetry<DeezerTrackResponse>(
        `https://api.deezer.com/track/${matchedId}`
      );

      if (
        fullTrack &&
        !fullTrack.error &&
        typeof fullTrack.bpm === "number" &&
        Number.isFinite(fullTrack.bpm) &&
        fullTrack.bpm > 0
      ) {
        return {
          bpm: roundOneDecimal(fullTrack.bpm),
          loudness: toFiniteOrNull(fullTrack.gain),
          source: "deezer_search",
        };
      }

      return null;
    } catch {
      return null;
    }
  }

  /**
   * Enriquece uma lista de faixas com BPM, Camelot, energia e descritores de áudio.
   */
  public async getFeaturesForTracks(
    tracks: SpotifyTrack[],
    options: { forceRefresh?: boolean } = {}
  ): Promise<AudioFeaturesBatchResult> {
    const forceRefresh = options.forceRefresh ?? false;
    const diskCache = this.loadDiskCache();
    let cacheModified = false;

    const resolvedByKey = new Map<string, TrackAudioFeatures>();
    const cacheHitsByKey = new Set<string>();
    const pendingTracksById = new Map<string, SpotifyTrack>();
    const tracksWithoutId: Array<{ key: string; track: SpotifyTrack }> = [];

    for (const track of tracks) {
      const trackId = extractTrackId(track.uri);
      const cacheKey = trackId || track.uri;

      if (trackId && !forceRefresh && diskCache[trackId]) {
        const cachedEntry = diskCache[trackId];
        resolvedByKey.set(trackId, { ...cachedEntry, cached: true });
        cacheHitsByKey.add(trackId);
        continue;
      }

      if (trackId) {
        if (!pendingTracksById.has(trackId)) {
          pendingTracksById.set(trackId, track);
        }
      } else {
        if (!resolvedByKey.has(cacheKey) && !tracksWithoutId.some((item) => item.key === cacheKey)) {
          tracksWithoutId.push({ key: cacheKey, track });
        }
      }
    }

    // 1. Provedor primário: ReccoBeats em lotes de até 40 Spotify Track IDs
    const pendingIds = Array.from(pendingTracksById.keys());
    for (let i = 0; i < pendingIds.length; i += 40) {
      const chunk = pendingIds.slice(i, i + 40);
      await this.fetchReccoBeatsBatch(chunk, pendingTracksById, resolvedByKey);
    }

    // 2. Fallback Deezer (concorrência limitada) para faixas ainda sem BPM
    if (this.enableDeezerFallback) {
      const fallbackQueue: Array<{ key: string; trackId: string | null; track: SpotifyTrack }> = [];

      for (const [id, track] of pendingTracksById.entries()) {
        const current = resolvedByKey.get(id);
        if (!current || current.bpm === null) {
          fallbackQueue.push({ key: id, trackId: id, track });
        }
      }
      for (const item of tracksWithoutId) {
        fallbackQueue.push({ key: item.key, trackId: null, track: item.track });
      }

      let cursor = 0;
      const workerCount = Math.min(this.deezerConcurrency, fallbackQueue.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (cursor < fallbackQueue.length) {
          const next = fallbackQueue[cursor++];
          if (!next) break;

          const deezerHit = await this.fetchDeezerFallbackForTrack(next.track);
          if (deezerHit) {
            const existing = resolvedByKey.get(next.key) ?? emptyFeatures();
            resolvedByKey.set(next.key, {
              ...existing,
              source: deezerHit.source,
              bpm: deezerHit.bpm,
              loudness: existing.loudness ?? deezerHit.loudness,
              cached: false,
              updated_at: new Date().toISOString(),
            });
          }
        }
      });

      await Promise.all(workers);
    }

    // 3. Persistir novas entradas válidas em cache local
    for (const [id] of pendingTracksById.entries()) {
      const resolved = resolvedByKey.get(id);
      if (resolved && (resolved.bpm !== null || resolved.camelot !== null)) {
        const { cached: _omitCached, ...toPersist } = resolved;
        diskCache[id] = toPersist;
        cacheModified = true;
      }
    }

    if (cacheModified) {
      this.saveDiskCache(diskCache);
    }

    // 4. Montar saída na ordem original + estatísticas agregadas
    const sources: Record<AudioFeatureSource, number> & { cache_hits: number } = {
      reccobeats: 0,
      deezer_isrc: 0,
      deezer_search: 0,
      none: 0,
      cache_hits: 0,
    };

    let withBpm = 0;
    let withCamelot = 0;
    let withEnergy = 0;
    let missingAll = 0;

    const enrichedTracks: TrackWithAudioFeatures[] = tracks.map((track) => {
      const trackId = extractTrackId(track.uri);
      const lookupKey = trackId || track.uri;
      const resolved = resolvedByKey.get(lookupKey) ?? emptyFeatures();

      if (resolved.bpm !== null) withBpm++;
      if (resolved.camelot !== null) withCamelot++;
      if (resolved.energy !== null) withEnergy++;
      if (resolved.bpm === null && resolved.camelot === null && resolved.energy === null) {
        missingAll++;
      }

      sources[resolved.source]++;
      if (resolved.cached) {
        sources.cache_hits++;
      }

      return {
        ...track,
        features: { ...resolved },
      };
    });

    const totalTracks = tracks.length;
    const coveragePct =
      totalTracks > 0 ? roundOneDecimal(((totalTracks - missingAll) / totalTracks) * 100) : 0;

    return {
      tracks: enrichedTracks,
      stats: {
        total_tracks: totalTracks,
        with_bpm: withBpm,
        with_camelot: withCamelot,
        with_energy: withEnergy,
        missing_all: missingAll,
        coverage_pct: coveragePct,
        sources,
      },
    };
  }
}
