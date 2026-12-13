import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface SpotifyConfig {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  backupDir?: string;
  maxRetries?: number;
}

export interface SpotifyTrack {
  uri: string;
  name: string;
  artists: string[];
  album?: string;
  release_date?: string;
  duration_ms?: number;
  added_at?: string;
  isrc?: string;
}

interface RawSpotifyTrackItem {
  uri: string;
  name: string;
  artists?: Array<{ name: string }>;
  album?: { name: string; release_date?: string };
  duration_ms?: number;
  external_ids?: { isrc?: string };
  external_urls?: { spotify: string };
}

export interface SpotifyArtist {
  id: string;
  uri: string;
  name: string;
  genres: string[];
  popularity?: number;
  url?: string;
}

export interface PlaylistSummary {
  id: string;
  name: string;
  description: string | null;
  total_tracks: number;
  public: boolean | null;
  collaborative: boolean;
  owner: string;
  url: string;
}

export interface SearchTrackResult {
  query: string;
  found: boolean;
  uri?: string;
  name?: string;
  artists?: string[];
  album?: string;
  release_date?: string;
  duration_ms?: number;
  url?: string;
  isrc?: string;
}

export interface RecentlyPlayedItem {
  played_at: string;
  uri: string;
  name: string;
  artists: string[];
  album?: string;
  duration_ms?: number;
  isrc?: string;
}

export interface CurrentPlaybackInfo {
  is_playing: boolean;
  currently_playing_type?: string;
  progress_ms?: number | null;
  device?: {
    name: string;
    type: string;
    volume_percent: number | null;
  };
  track?: SpotifyTrack | null;
}

export interface SpotifyDevice {
  id: string | null;
  is_active: boolean;
  is_private_session: boolean;
  is_restricted: boolean;
  name: string;
  type: string;
  volume_percent: number | null;
}

export interface PlaybackDevicesResult {
  devices: SpotifyDevice[];
  premium_required?: boolean;
  fallback_applied?: string;
  message?: string;
}

export interface PlaybackQueueResult {
  currently_playing: SpotifyTrack | null;
  queue: SpotifyTrack[];
  premium_required?: boolean;
  fallback_applied?: "currently_playing_only";
  message?: string;
}

export type PlaybackAction = "play" | "pause" | "next" | "previous";

export interface ControlPlaybackOptions {
  action: PlaybackAction;
  device_id?: string;
  context_uri?: string;
  uris?: string[];
  offset_position?: number;
  position_ms?: number;
}

export interface ControlPlaybackResult {
  executed: boolean;
  action: PlaybackAction;
  device_id?: string;
  premium_required?: boolean;
  no_active_device?: boolean;
  available_devices?: SpotifyDevice[];
  open_urls?: string[];
  current_playback?: CurrentPlaybackInfo | null;
  message: string;
}

export interface AddToQueueOptions {
  uris: string[];
  device_id?: string;
  fallback_to_playlist?: boolean;
  fallback_playlist_id?: string;
  fallback_playlist_name?: string;
}

export interface AddToQueueResult {
  executed: boolean;
  queued_count: number;
  queued_uris: string[];
  device_id?: string;
  premium_required?: boolean;
  no_active_device?: boolean;
  available_devices?: SpotifyDevice[];
  fallback_applied?: "direct_links" | "playlist" | "select_device";
  fallback_playlist?: {
    id: string;
    name: string;
    url: string;
    created: boolean;
    added_tracks: number;
  };
  open_urls?: string[];
  message: string;
}

export class SpotifyApiError extends Error {
  public readonly status: number;
  public readonly reason?: string;
  public readonly endpoint: string;

  constructor(message: string, status: number, endpoint: string, reason?: string) {
    super(message);
    this.name = "SpotifyApiError";
    this.status = status;
    this.endpoint = endpoint;
    this.reason = reason;
  }
}

export function isPremiumRequiredError(err: unknown): boolean {
  if (err instanceof SpotifyApiError) {
    if (err.status === 403 && err.reason === "PREMIUM_REQUIRED") {
      return true;
    }
    return err.status === 403 && /premium\s+required/i.test(err.message);
  }
  return false;
}

export function isNoActiveDeviceError(err: unknown): boolean {
  if (err instanceof SpotifyApiError) {
    if (err.status === 404 && err.reason === "NO_ACTIVE_DEVICE") {
      return true;
    }
    return (
      err.status === 404 &&
      (/no\s+active\s+device/i.test(err.message) || /player command failed/i.test(err.message))
    );
  }
  return false;
}

export interface PlaylistBackupMetadata {
  backup_id: string;
  playlist_id: string;
  created_at: string;
  reason: string;
  total_tracks: number;
  file_path: string;
}

export interface PlaylistBackupData extends PlaylistBackupMetadata {
  tracks: SpotifyTrack[];
}

export type DuplicateMatchMode = "uri" | "title_artist";

export interface DeduplicateResult {
  playlist_id: string;
  dry_run: boolean;
  match_by: DuplicateMatchMode;
  original_count: number;
  unique_count: number;
  removed_count: number;
  duplicates: Array<{
    uri: string;
    name: string;
    artists: string[];
    reason: string;
  }>;
  backup_id?: string;
}

export type SortCriterion =
  | "name"
  | "artist"
  | "album"
  | "duration"
  | "release_date"
  | "added_at";

export type SortOrder = "asc" | "desc";

export interface SortPlaylistResult {
  success: boolean;
  playlist_id: string;
  criteria: SortCriterion;
  order: SortOrder;
  total_tracks: number;
  backup_id?: string;
  preview_first_5: string[];
}

export function cleanPlaylistId(input: string): string {
  const trimmed = input.trim();
  if (trimmed.startsWith("spotify:playlist:")) {
    return trimmed.replace("spotify:playlist:", "");
  }
  const match = trimmed.match(/playlist\/([a-zA-Z0-9]+)/);
  if (match) {
    return match[1];
  }
  return trimmed;
}

export function cleanTrackUri(input: string): string {
  const trimmed = input.trim();
  if (trimmed.startsWith("spotify:track:") || trimmed.startsWith("spotify:episode:")) {
    return trimmed;
  }
  const match = trimmed.match(/track\/([a-zA-Z0-9]+)/);
  if (match) {
    return `spotify:track:${match[1]}`;
  }
  const epMatch = trimmed.match(/episode\/([a-zA-Z0-9]+)/);
  if (epMatch) {
    return `spotify:episode:${epMatch[1]}`;
  }
  if (/^[a-zA-Z0-9_]+$/.test(trimmed)) {
    return `spotify:track:${trimmed}`;
  }
  return trimmed;
}

function cleanContextUri(input: string): string {
  const trimmed = input.trim();
  if (/^spotify:(playlist|album|artist|show):[a-zA-Z0-9_]+$/.test(trimmed)) {
    return trimmed;
  }
  const urlMatch = trimmed.match(/open\.spotify\.com\/(playlist|album|artist|show)\/([a-zA-Z0-9_]+)/);
  if (urlMatch) {
    return `spotify:${urlMatch[1]}:${urlMatch[2]}`;
  }
  return trimmed;
}

export function extractTrackId(input: string): string | null {
  const uri = cleanTrackUri(input);
  if (uri.startsWith("spotify:track:")) {
    const id = uri.slice("spotify:track:".length);
    return id || null;
  }
  return null;
}

export function spotifyUriToWebUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }
  if (/^https?:\/\/open\.spotify\.com\/.+/i.test(trimmed)) {
    return trimmed;
  }
  const uriMatch = trimmed.match(/^spotify:(track|playlist|album|artist|episode):([a-zA-Z0-9_]+)$/);
  if (uriMatch) {
    return `https://open.spotify.com/${uriMatch[1]}/${uriMatch[2]}`;
  }
  const cleanedTrack = cleanTrackUri(trimmed);
  const trackMatch = cleanedTrack.match(/^spotify:track:([a-zA-Z0-9_]+)$/);
  if (trackMatch) {
    return `https://open.spotify.com/track/${trackMatch[1]}`;
  }
  return null;
}

function mapRawSpotifyTrack(item: RawSpotifyTrackItem, addedAt?: string): SpotifyTrack {
  return {
    uri: item.uri,
    name: item.name,
    artists: (item.artists || []).map((a) => a.name),
    album: item.album?.name,
    release_date: item.album?.release_date,
    duration_ms: item.duration_ms,
    ...(addedAt !== undefined ? { added_at: addedAt } : {}),
    ...(item.external_ids?.isrc ? { isrc: item.external_ids.isrc } : {}),
  };
}

/**
 * Normaliza o título de uma faixa removendo sufixos comuns de remasterização
 * para comparação inteligente de duplicatas.
 */
export function normalizeTrackSignature(name: string, artists: string[]): string {
  const normalizedTitle = name
    .toLowerCase()
    .replace(
      /\s*[-–—]\s*((\d{4}\s+)?remaster(ed)?(\s+\d{4})?|mono|stereo|single version|album version|radio edit).*$/i,
      ""
    )
    .replace(
      /\s*\(((\d{4}\s+)?remaster(ed)?(\s+\d{4})?|feat\..*|with\s+.*)\)/gi,
      ""
    )
    .replace(
      /\s*\[((\d{4}\s+)?remaster(ed)?(\s+\d{4})?|feat\..*)\]/gi,
      ""
    )
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

  const primaryArtist = (artists[0] || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

  return `${normalizedTitle}:::${primaryArtist}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class SpotifyClient {
  private clientId: string;
  private clientSecret: string;
  private refreshToken: string;
  private accessToken: string | null = null;
  private tokenExpiresAt = 0;
  private backupDir: string;
  private maxRetries: number;

  constructor(config: SpotifyConfig) {
    this.clientId = config.clientId;
    this.clientSecret = config.clientSecret;
    this.refreshToken = config.refreshToken;
    this.backupDir =
      config.backupDir ||
      process.env.SPOTIFY_BACKUP_DIR ||
      path.join(os.homedir(), ".cache", "mcp-spotify-curator", "backups");
    this.maxRetries = config.maxRetries ?? 3;
  }

  public async getAccessToken(): Promise<string> {
    // Se o token ainda for válido por pelo menos 60 segundos, reutiliza
    if (this.accessToken && Date.now() < this.tokenExpiresAt - 60000) {
      return this.accessToken;
    }

    const authHeader = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString("base64");
    const params = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: this.refreshToken,
    });

    const response = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: {
        Authorization: `Basic ${authHeader}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Falha ao renovar token do Spotify (${response.status}): ${errorText}`);
    }

    const data = (await response.json()) as {
      access_token: string;
      token_type: string;
      scope: string;
      expires_in: number;
      refresh_token?: string;
    };

    this.accessToken = data.access_token;
    this.tokenExpiresAt = Date.now() + data.expires_in * 1000;

    if (data.refresh_token) {
      this.refreshToken = data.refresh_token;
    }

    return this.accessToken;
  }

  private async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    let token = await this.getAccessToken();
    const url = endpoint.startsWith("http")
      ? endpoint
      : `https://api.spotify.com/v1${endpoint.startsWith("/") ? "" : "/"}${endpoint}`;

    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      ...((options.headers as Record<string, string>) || {}),
    };

    if (options.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }

    let attempt = 0;
    let refreshed401 = false;

    while (true) {
      const response = await fetch(url, {
        ...options,
        headers,
      });

      // Se receber 401 Unauthorized, renova o token e tenta novamente uma única vez
      if (response.status === 401 && !refreshed401) {
        refreshed401 = true;
        this.accessToken = null;
        token = await this.getAccessToken();
        headers.Authorization = `Bearer ${token}`;
        continue;
      }

      // Tratamento de Rate Limiting (HTTP 429) e erros transitórios (502, 503, 504)
      if (
        (response.status === 429 ||
          response.status === 502 ||
          response.status === 503 ||
          response.status === 504) &&
        attempt < this.maxRetries
      ) {
        attempt++;
        const retryAfterHeader = response.headers.get("retry-after");
        let waitMs = Math.min(1000 * Math.pow(2, attempt - 1), 10000);
        if (retryAfterHeader) {
          const parsedSeconds = Number(retryAfterHeader);
          if (!Number.isNaN(parsedSeconds) && parsedSeconds >= 0) {
            waitMs = Math.min(parsedSeconds * 1000, 30000);
          }
        }
        await sleep(waitMs);
        continue;
      }

      if (response.status === 204) {
        return null as T;
      }

      if (!response.ok) {
        let message = response.statusText;
        let reason: string | undefined;
        try {
          const errorJson = (await response.json()) as {
            error?: { message?: string; reason?: string };
          };
          if (errorJson?.error?.message) {
            message = errorJson.error.message;
          }
          if (errorJson?.error?.reason) {
            reason = errorJson.error.reason;
          }
        } catch {
          // Fallback para statusText
        }

        const isPremiumReason =
          reason === "PREMIUM_REQUIRED" || /premium\s+required/i.test(message);

        if (
          response.status === 403 &&
          !isPremiumReason &&
          (endpoint.includes("/me/tracks") ||
            endpoint.includes("/me/top") ||
            endpoint.includes("/me/player"))
        ) {
          throw new SpotifyApiError(
            `Spotify API error [403]: ${message}. Dica: Este recurso exige escopos adicionais do usuário (leitura ou controle de playback). Execute 'pnpm run auth:setup' no terminal para atualizar suas permissões OAuth.`,
            403,
            endpoint,
            reason
          );
        }

        throw new SpotifyApiError(
          `Spotify API error [${response.status}]: ${message}`,
          response.status,
          endpoint,
          reason
        );
      }

      const text = await response.text();
      if (!text) {
        return null as T;
      }
      return JSON.parse(text) as T;
    }
  }

  /**
   * Obtém informações do perfil do usuário autenticado.
   */
  public async getCurrentUser(): Promise<{ id: string; display_name: string }> {
    return this.request<{ id: string; display_name: string }>("/me");
  }

  /**
   * Lista as playlists do usuário autenticado.
   */
  public async listUserPlaylists(limit = 50): Promise<PlaylistSummary[]> {
    const safeLimit = Math.min(Math.max(limit, 1), 50);
    const data = await this.request<{
      items: Array<{
        id: string;
        name: string;
        description: string | null;
        tracks?: { total: number };
        items?: { total: number };
        public: boolean | null;
        collaborative: boolean;
        owner?: { display_name?: string; id: string };
        external_urls?: { spotify: string };
      }>;
    }>(`/me/playlists?limit=${safeLimit}`);

    return (data.items || []).map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      total_tracks: p.tracks?.total ?? p.items?.total ?? 0,
      public: p.public,
      collaborative: p.collaborative,
      owner: p.owner?.display_name || p.owner?.id || "Desconhecido",
      url: p.external_urls?.spotify || `https://open.spotify.com/playlist/${p.id}`,
    }));
  }

  /**
   * Retorna todas as faixas de uma playlist com detalhes higienizados.
   */
  public async getPlaylistTracks(playlistId: string): Promise<SpotifyTrack[]> {
    const id = cleanPlaylistId(playlistId);
    const tracks: SpotifyTrack[] = [];
    let offset = 0;
    const limit = 100;
    const maxTracks = 1000; // Limite de proteção contra paginação infinita

    while (offset < maxTracks) {
      const data = await this.request<{
        items: Array<{
          added_at?: string;
          track?: RawSpotifyTrackItem | null;
          item?: RawSpotifyTrackItem | null;
        }>;
        total: number;
        next: string | null;
      }>(`/playlists/${encodeURIComponent(id)}/items?limit=${limit}&offset=${offset}`);

      if (!data.items || data.items.length === 0) {
        break;
      }

      for (const entry of data.items) {
        const item = entry.item || entry.track;
        if (item && item.uri) {
          tracks.push(mapRawSpotifyTrack(item, entry.added_at));
        }
      }

      if (!data.next || tracks.length >= data.total) {
        break;
      }

      offset += limit;
    }

    return tracks;
  }

  /**
   * Busca faixas no catálogo do Spotify a partir de uma lista de termos de pesquisa.
   * Suporta filtros avançados do Spotify como 'artist:', 'album:', 'year:', 'genre:'.
   */
  public async searchTracks(queries: string[]): Promise<SearchTrackResult[]> {
    const results: SearchTrackResult[] = [];

    for (const query of queries) {
      const trimmedQuery = query.trim();
      if (!trimmedQuery) continue;

      try {
        const data = await this.request<{
          tracks?: {
            items: Array<RawSpotifyTrackItem>;
          };
        }>(`/search?q=${encodeURIComponent(trimmedQuery)}&type=track&limit=1`);

        const topTrack = data.tracks?.items?.[0];
        if (topTrack) {
          results.push({
            query: trimmedQuery,
            found: true,
            uri: topTrack.uri,
            name: topTrack.name,
            artists: (topTrack.artists || []).map((a) => a.name),
            album: topTrack.album?.name,
            release_date: topTrack.album?.release_date,
            duration_ms: topTrack.duration_ms,
            url: topTrack.external_urls?.spotify,
            ...(topTrack.external_ids?.isrc ? { isrc: topTrack.external_ids.isrc } : {}),
          });
        } else {
          results.push({
            query: trimmedQuery,
            found: false,
          });
        }
      } catch {
        results.push({
          query: trimmedQuery,
          found: false,
        });
      }
    }

    return results;
  }

  /**
   * Cria uma nova playlist para o usuário autenticado.
   */
  public async createPlaylist(
    name: string,
    description?: string,
    isPublic = false
  ): Promise<{ id: string; name: string; description: string | null; url: string; uri: string }> {
    const data = await this.request<{
      id: string;
      name: string;
      description: string | null;
      external_urls?: { spotify: string };
      uri: string;
    }>(`/me/playlists`, {
      method: "POST",
      body: JSON.stringify({
        name,
        description: description || "",
        public: isPublic,
      }),
    });

    return {
      id: data.id,
      name: data.name,
      description: data.description,
      url: data.external_urls?.spotify || `https://open.spotify.com/playlist/${data.id}`,
      uri: data.uri,
    };
  }

  // ============================================================================
  // Sistema de Backup / Snapshot Local
  // ============================================================================

  /**
   * Cria um backup JSON local com as faixas atuais da playlist antes de operações destrutivas.
   */
  public async createPlaylistBackup(
    playlistId: string,
    reason = "manual",
    prefetchedTracks?: SpotifyTrack[]
  ): Promise<PlaylistBackupMetadata> {
    const id = cleanPlaylistId(playlistId);
    const tracks = prefetchedTracks ?? (await this.getPlaylistTracks(id));

    fs.mkdirSync(this.backupDir, { recursive: true });

    const now = new Date();
    const safeTimestamp = now.toISOString().replace(/[:.]/g, "-");
    const backupId = `${id}_${safeTimestamp}`;
    const filePath = path.join(this.backupDir, `${backupId}.json`);

    const backupData: PlaylistBackupData = {
      backup_id: backupId,
      playlist_id: id,
      created_at: now.toISOString(),
      reason,
      total_tracks: tracks.length,
      file_path: filePath,
      tracks,
    };

    fs.writeFileSync(filePath, JSON.stringify(backupData, null, 2), "utf-8");
    this.pruneOldBackups(id, 20);

    return {
      backup_id: backupData.backup_id,
      playlist_id: backupData.playlist_id,
      created_at: backupData.created_at,
      reason: backupData.reason,
      total_tracks: backupData.total_tracks,
      file_path: backupData.file_path,
    };
  }

  private pruneOldBackups(playlistId: string, keepMax = 20): void {
    try {
      if (!fs.existsSync(this.backupDir)) return;
      const files = fs
        .readdirSync(this.backupDir)
        .filter((f) => f.startsWith(`${playlistId}_`) && f.endsWith(".json"))
        .sort()
        .reverse();

      for (const oldFile of files.slice(keepMax)) {
        fs.unlinkSync(path.join(this.backupDir, oldFile));
      }
    } catch {
      // Ignora erros de limpeza de cache
    }
  }

  /**
   * Lista os backups locais disponíveis (opcionalmente filtrados por playlist).
   */
  public listPlaylistBackups(playlistId?: string): PlaylistBackupMetadata[] {
    if (!fs.existsSync(this.backupDir)) {
      return [];
    }

    const cleanId = playlistId ? cleanPlaylistId(playlistId) : undefined;
    const files = fs
      .readdirSync(this.backupDir)
      .filter((f) => f.endsWith(".json") && (!cleanId || f.startsWith(`${cleanId}_`)))
      .sort()
      .reverse();

    const backups: PlaylistBackupMetadata[] = [];
    for (const file of files) {
      try {
        const fullPath = path.join(this.backupDir, file);
        const raw = JSON.parse(fs.readFileSync(fullPath, "utf-8")) as PlaylistBackupData;
        backups.push({
          backup_id: raw.backup_id,
          playlist_id: raw.playlist_id,
          created_at: raw.created_at,
          reason: raw.reason,
          total_tracks: raw.total_tracks,
          file_path: fullPath,
        });
      } catch {
        // Ignora arquivos corrompidos
      }
    }

    return backups;
  }

  /**
   * Restaura as faixas de uma playlist a partir de um backup local.
   */
  public async restorePlaylistBackup(
    playlistId: string,
    backupId?: string
  ): Promise<{
    success: boolean;
    playlist_id: string;
    restored_backup_id: string;
    restored_tracks: number;
    pre_restore_backup_id?: string;
  }> {
    const id = cleanPlaylistId(playlistId);
    const backups = this.listPlaylistBackups(id);

    if (backups.length === 0) {
      throw new Error(`Nenhum backup encontrado para a playlist '${id}'.`);
    }

    const targetMeta = backupId
      ? backups.find((b) => b.backup_id === backupId)
      : backups[0];

    if (!targetMeta) {
      throw new Error(`Backup '${backupId}' não encontrado para a playlist '${id}'.`);
    }

    const raw = JSON.parse(fs.readFileSync(targetMeta.file_path, "utf-8")) as PlaylistBackupData;
    const uris = (raw.tracks || []).map((t) => t.uri);

    const result = await this.updatePlaylistTracks(id, uris, {
      reason: `before_restore_${targetMeta.backup_id}`,
    });

    return {
      success: true,
      playlist_id: id,
      restored_backup_id: targetMeta.backup_id,
      restored_tracks: uris.length,
      pre_restore_backup_id: result.backup_id,
    };
  }

  // ============================================================================
  // Operações de Faixas (Substituição, Adição e Remoção Atômica)
  // ============================================================================

  /**
   * Substitui todas as faixas da playlist pela nova lista ordenada de URIs.
   * Salva automaticamente um backup local antes de sobrescrever.
   */
  public async updatePlaylistTracks(
    playlistId: string,
    uris: string[],
    options: { skipBackup?: boolean; reason?: string; prefetchedTracks?: SpotifyTrack[] } = {}
  ): Promise<{
    success: boolean;
    playlist_id: string;
    total_tracks: number;
    backup_id?: string;
  }> {
    const id = cleanPlaylistId(playlistId);
    const cleanedUris = uris.map(cleanTrackUri);

    let backupId: string | undefined;
    if (!options.skipBackup) {
      try {
        const backup = await this.createPlaylistBackup(
          id,
          options.reason || "update_playlist_tracks",
          options.prefetchedTracks
        );
        backupId = backup.backup_id;
      } catch {
        // Continua mesmo se não conseguir criar backup
      }
    }

    // Se estiver vazio, esvazia a playlist
    if (cleanedUris.length === 0) {
      await this.request(`/playlists/${encodeURIComponent(id)}/items`, {
        method: "PUT",
        body: JSON.stringify({ uris: [] }),
      });
      return { success: true, playlist_id: id, total_tracks: 0, backup_id: backupId };
    }

    // Spotify PUT substitui até os primeiros 100 itens
    const firstBatch = cleanedUris.slice(0, 100);
    await this.request(`/playlists/${encodeURIComponent(id)}/items`, {
      method: "PUT",
      body: JSON.stringify({ uris: firstBatch }),
    });

    // Se houver mais faixas além de 100, adiciona em lotes com POST
    for (let i = 100; i < cleanedUris.length; i += 100) {
      const nextBatch = cleanedUris.slice(i, i + 100);
      await this.request(`/playlists/${encodeURIComponent(id)}/items`, {
        method: "POST",
        body: JSON.stringify({ uris: nextBatch }),
      });
    }

    return {
      success: true,
      playlist_id: id,
      total_tracks: cleanedUris.length,
      backup_id: backupId,
    };
  }

  /**
   * Adiciona faixas a uma playlist de forma atômica sem sobrescrever as existentes.
   */
  public async addTracksToPlaylist(
    playlistId: string,
    uris: string[],
    position?: number
  ): Promise<{
    success: boolean;
    playlist_id: string;
    added_tracks: number;
    position?: number;
  }> {
    const id = cleanPlaylistId(playlistId);
    const cleanedUris = uris.map(cleanTrackUri).filter(Boolean);

    if (cleanedUris.length === 0) {
      return { success: true, playlist_id: id, added_tracks: 0, position };
    }

    for (let i = 0; i < cleanedUris.length; i += 100) {
      const batch = cleanedUris.slice(i, i + 100);
      const body: { uris: string[]; position?: number } = { uris: batch };
      if (position !== undefined && position >= 0) {
        body.position = position + i;
      }

      await this.request(`/playlists/${encodeURIComponent(id)}/items`, {
        method: "POST",
        body: JSON.stringify(body),
      });
    }

    return {
      success: true,
      playlist_id: id,
      added_tracks: cleanedUris.length,
      position,
    };
  }

  /**
   * Remove faixas específicas de uma playlist de forma atômica.
   * Cria backup automático antes da remoção.
   */
  public async removeTracksFromPlaylist(
    playlistId: string,
    uris: string[]
  ): Promise<{
    success: boolean;
    playlist_id: string;
    removed_uris_count: number;
    backup_id?: string;
  }> {
    const id = cleanPlaylistId(playlistId);
    const cleanedUris = Array.from(new Set(uris.map(cleanTrackUri).filter(Boolean)));

    if (cleanedUris.length === 0) {
      return { success: true, playlist_id: id, removed_uris_count: 0 };
    }

    let backupId: string | undefined;
    try {
      const backup = await this.createPlaylistBackup(id, "remove_tracks_from_playlist");
      backupId = backup.backup_id;
    } catch {
      // Prossegue mesmo se o backup falhar
    }

    for (let i = 0; i < cleanedUris.length; i += 100) {
      const batch = cleanedUris.slice(i, i + 100);
      await this.request(`/playlists/${encodeURIComponent(id)}/items`, {
        method: "DELETE",
        body: JSON.stringify({
          items: batch.map((uri) => ({ uri })),
        }),
      });
    }

    return {
      success: true,
      playlist_id: id,
      removed_uris_count: cleanedUris.length,
      backup_id: backupId,
    };
  }

  // ============================================================================
  // Curadoria Inteligente (Deduplicação e Ordenação)
  // ============================================================================

  /**
   * Identifica e opcionalmente remove faixas duplicadas de uma playlist
   * por URI exato ou combinação normalizada de Título + Artista.
   */
  public async deduplicatePlaylist(
    playlistId: string,
    options: { dryRun?: boolean; matchBy?: DuplicateMatchMode } = {}
  ): Promise<DeduplicateResult> {
    const id = cleanPlaylistId(playlistId);
    const dryRun = options.dryRun ?? false;
    const matchBy = options.matchBy ?? "title_artist";

    const tracks = await this.getPlaylistTracks(id);
    const seenUris = new Set<string>();
    const seenSignatures = new Set<string>();

    const uniqueTracks: SpotifyTrack[] = [];
    const duplicates: DeduplicateResult["duplicates"] = [];

    for (const track of tracks) {
      if (seenUris.has(track.uri)) {
        duplicates.push({
          uri: track.uri,
          name: track.name,
          artists: track.artists,
          reason: "URI idêntico",
        });
        continue;
      }

      if (matchBy === "title_artist") {
        const sig = normalizeTrackSignature(track.name, track.artists);
        if (seenSignatures.has(sig)) {
          duplicates.push({
            uri: track.uri,
            name: track.name,
            artists: track.artists,
            reason: "Mesmo título e artista principal",
          });
          continue;
        }
        seenSignatures.add(sig);
      }

      seenUris.add(track.uri);
      uniqueTracks.push(track);
    }

    let backupId: string | undefined;
    if (!dryRun && duplicates.length > 0) {
      const updateRes = await this.updatePlaylistTracks(
        id,
        uniqueTracks.map((t) => t.uri),
        {
          reason: "deduplicate_playlist",
          prefetchedTracks: tracks,
        }
      );
      backupId = updateRes.backup_id;
    }

    return {
      playlist_id: id,
      dry_run: dryRun,
      match_by: matchBy,
      original_count: tracks.length,
      unique_count: uniqueTracks.length,
      removed_count: duplicates.length,
      duplicates,
      backup_id: backupId,
    };
  }

  /**
   * Ordena as faixas de uma playlist por critério específico e salva backup prévio.
   */
  public async sortPlaylistBy(
    playlistId: string,
    criteria: SortCriterion,
    order: SortOrder = "asc"
  ): Promise<SortPlaylistResult> {
    const id = cleanPlaylistId(playlistId);
    const tracks = await this.getPlaylistTracks(id);

    const direction = order === "desc" ? -1 : 1;
    const sorted = [...tracks].sort((a, b) => {
      switch (criteria) {
        case "name":
          return a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" }) * direction;
        case "artist": {
          const artistA = a.artists[0] || "";
          const artistB = b.artists[0] || "";
          const cmp = artistA.localeCompare(artistB, "pt-BR", { sensitivity: "base" });
          return (cmp !== 0 ? cmp : a.name.localeCompare(b.name, "pt-BR")) * direction;
        }
        case "album": {
          const albumA = a.album || "";
          const albumB = b.album || "";
          const cmp = albumA.localeCompare(albumB, "pt-BR", { sensitivity: "base" });
          return (cmp !== 0 ? cmp : a.name.localeCompare(b.name, "pt-BR")) * direction;
        }
        case "duration":
          return ((a.duration_ms ?? 0) - (b.duration_ms ?? 0)) * direction;
        case "release_date": {
          const dateA = a.release_date || "";
          const dateB = b.release_date || "";
          return dateA.localeCompare(dateB) * direction;
        }
        case "added_at": {
          const addedA = a.added_at || "";
          const addedB = b.added_at || "";
          return addedA.localeCompare(addedB) * direction;
        }
        default:
          return 0;
      }
    });

    const updateRes = await this.updatePlaylistTracks(
      id,
      sorted.map((t) => t.uri),
      {
        reason: `sort_by_${criteria}_${order}`,
        prefetchedTracks: tracks,
      }
    );

    return {
      success: true,
      playlist_id: id,
      criteria,
      order,
      total_tracks: sorted.length,
      backup_id: updateRes.backup_id,
      preview_first_5: sorted
        .slice(0, 5)
        .map((t) => `${t.name} - ${t.artists.join(", ")}`),
    };
  }

  // ============================================================================
  // Contexto Musical do Usuário (Curtidas, Top Artistas/Faixas, Histórico e Player)
  // ============================================================================

  /**
   * Obtém as músicas curtidas (salvas na biblioteca) do usuário.
   */
  public async getUserSavedTracks(limit = 50, offset = 0): Promise<SpotifyTrack[]> {
    const safeLimit = Math.min(Math.max(limit, 1), 50);
    const data = await this.request<{
      items: Array<{
        added_at?: string;
        track?: RawSpotifyTrackItem | null;
        item?: RawSpotifyTrackItem | null;
      }>;
    }>(`/me/tracks?limit=${safeLimit}&offset=${Math.max(offset, 0)}`);

    const tracks: SpotifyTrack[] = [];
    for (const entry of data.items || []) {
      const item = entry.item || entry.track;
      if (item && item.uri) {
        tracks.push(mapRawSpotifyTrack(item, entry.added_at));
      }
    }

    return tracks;
  }

  /**
   * Obtém os artistas ou faixas mais ouvidos pelo usuário em determinado período.
   */
  public async getUserTopItems(
    type: "artists" | "tracks",
    timeRange: "short_term" | "medium_term" | "long_term" = "medium_term",
    limit = 20
  ): Promise<SpotifyArtist[] | SpotifyTrack[]> {
    const safeLimit = Math.min(Math.max(limit, 1), 50);

    if (type === "artists") {
      const data = await this.request<{
        items: Array<{
          id: string;
          uri: string;
          name: string;
          genres?: string[];
          popularity?: number;
          external_urls?: { spotify: string };
        }>;
      }>(`/me/top/artists?time_range=${timeRange}&limit=${safeLimit}`);

      return (data.items || []).map((artist) => ({
        id: artist.id,
        uri: artist.uri,
        name: artist.name,
        genres: artist.genres || [],
        popularity: artist.popularity,
        url: artist.external_urls?.spotify,
      }));
    }

    const data = await this.request<{
      items: Array<RawSpotifyTrackItem>;
    }>(`/me/top/tracks?time_range=${timeRange}&limit=${safeLimit}`);

    return (data.items || []).map((track) => mapRawSpotifyTrack(track));
  }

  /**
   * Obtém o histórico de faixas reproduzidas recentemente pelo usuário.
   */
  public async getRecentlyPlayed(limit = 50): Promise<RecentlyPlayedItem[]> {
    const safeLimit = Math.min(Math.max(limit, 1), 50);
    const data = await this.request<{
      items: Array<{
        played_at: string;
        track?: RawSpotifyTrackItem | null;
      }>;
    }>(`/me/player/recently-played?limit=${safeLimit}`);

    const items: RecentlyPlayedItem[] = [];
    for (const entry of data.items || []) {
      if (entry.track && entry.track.uri) {
        items.push({
          played_at: entry.played_at,
          uri: entry.track.uri,
          name: entry.track.name,
          artists: (entry.track.artists || []).map((a) => a.name),
          album: entry.track.album?.name,
          duration_ms: entry.track.duration_ms,
          ...(entry.track.external_ids?.isrc ? { isrc: entry.track.external_ids.isrc } : {}),
        });
      }
    }

    return items;
  }

  /**
   * Obtém informações sobre a faixa em reprodução no momento.
   */
  public async getCurrentPlayback(): Promise<CurrentPlaybackInfo> {
    const data = await this.request<{
      is_playing: boolean;
      currently_playing_type?: string;
      progress_ms?: number | null;
      device?: {
        name: string;
        type: string;
        volume_percent: number | null;
      };
      item?: RawSpotifyTrackItem | null;
    } | null>(`/me/player/currently-playing`);

    if (!data) {
      return {
        is_playing: false,
        track: null,
      };
    }

    return {
      is_playing: Boolean(data.is_playing),
      currently_playing_type: data.currently_playing_type,
      progress_ms: data.progress_ms,
      device: data.device,
      track: data.item ? mapRawSpotifyTrack(data.item) : null,
    };
  }

  // ============================================================================
  // Controle de Player & Fila (Spotify Connect com Fallback para Contas Free)
  // ============================================================================

  /**
   * Lista dispositivos disponíveis no Spotify Connect do usuário.
   */
  public async getPlaybackDevices(): Promise<PlaybackDevicesResult> {
    try {
      const data = await this.request<{ devices?: SpotifyDevice[] }>("/me/player/devices");
      return {
        devices: data?.devices || [],
      };
    } catch (err) {
      if (isPremiumRequiredError(err)) {
        return {
          devices: [],
          premium_required: true,
          fallback_applied: "open_spotify_app",
          message:
            "A listagem/seleção remota de dispositivos via Spotify Connect pode exigir conta Premium. Abra o app do Spotify manualmente no aparelho desejado.",
        };
      }
      throw err;
    }
  }

  /**
   * Obtém a faixa atual e a fila de reprodução do usuário (com fallback para contas Free).
   */
  public async getPlaybackQueue(): Promise<PlaybackQueueResult> {
    try {
      const data = await this.request<{
        currently_playing?: RawSpotifyTrackItem | null;
        queue?: Array<RawSpotifyTrackItem | null>;
      }>("/me/player/queue");

      const currentTrack =
        data?.currently_playing && data.currently_playing.uri
          ? mapRawSpotifyTrack(data.currently_playing)
          : null;

      const queueTracks = (data?.queue || [])
        .filter((item): item is RawSpotifyTrackItem => Boolean(item && item.uri))
        .map((item) => mapRawSpotifyTrack(item));

      return {
        currently_playing: currentTrack,
        queue: queueTracks,
      };
    } catch (err) {
      if (isPremiumRequiredError(err)) {
        const current = await this.getCurrentPlayback().catch(() => null);
        return {
          currently_playing: current?.track ?? null,
          queue: [],
          premium_required: true,
          fallback_applied: "currently_playing_only",
          message:
            "A leitura completa da fila (/me/player/queue) requer Spotify Premium. Exibindo apenas a faixa em reprodução no momento (fallback via /me/player/currently-playing).",
        };
      }
      throw err;
    }
  }

  /**
   * Controla a reprodução do Spotify (play, pause, next, previous) com fallback gracioso para contas Free ou sem dispositivo ativo.
   */
  public async controlPlayback(
    options: ControlPlaybackOptions
  ): Promise<ControlPlaybackResult> {
    if (options.context_uri && options.uris && options.uris.length > 0) {
      throw new Error("Informe apenas 'context_uri' ou 'uris', não ambos simultaneamente.");
    }

    const deviceQuery = options.device_id
      ? `?device_id=${encodeURIComponent(options.device_id)}`
      : "";

    try {
      switch (options.action) {
        case "play": {
          const body: Record<string, unknown> = {};
          if (options.context_uri) {
            body.context_uri = cleanContextUri(options.context_uri);
          } else if (options.uris && options.uris.length > 0) {
            body.uris = options.uris.map(cleanTrackUri);
          }
          if (options.offset_position !== undefined && (body.context_uri || body.uris)) {
            body.offset = { position: options.offset_position };
          }
          if (options.position_ms !== undefined) {
            body.position_ms = options.position_ms;
          }

          await this.request(`/me/player/play${deviceQuery}`, {
            method: "PUT",
            ...(Object.keys(body).length > 0 ? { body: JSON.stringify(body) } : {}),
          });
          break;
        }
        case "pause":
          await this.request(`/me/player/pause${deviceQuery}`, { method: "PUT" });
          break;
        case "next":
          await this.request(`/me/player/next${deviceQuery}`, { method: "POST" });
          break;
        case "previous":
          await this.request(`/me/player/previous${deviceQuery}`, { method: "POST" });
          break;
      }

      return {
        executed: true,
        action: options.action,
        ...(options.device_id ? { device_id: options.device_id } : {}),
        message: `Comando '${options.action}' executado com sucesso no Spotify.`,
      };
    } catch (err) {
      if (isPremiumRequiredError(err)) {
        const requestedTargets: string[] = [];
        if (options.context_uri) {
          const webUrl = spotifyUriToWebUrl(cleanContextUri(options.context_uri));
          if (webUrl) requestedTargets.push(webUrl);
        }
        if (options.uris && options.uris.length > 0) {
          for (const uri of options.uris) {
            const webUrl = spotifyUriToWebUrl(cleanTrackUri(uri));
            if (webUrl) requestedTargets.push(webUrl);
          }
        }

        const currentPlayback = await this.getCurrentPlayback().catch(() => null);
        if (requestedTargets.length === 0 && currentPlayback?.track?.uri) {
          const currentUrl = spotifyUriToWebUrl(currentPlayback.track.uri);
          if (currentUrl) requestedTargets.push(currentUrl);
        }

        return {
          executed: false,
          action: options.action,
          premium_required: true,
          ...(requestedTargets.length > 0 ? { open_urls: requestedTargets } : {}),
          current_playback: currentPlayback,
          message:
            "O controle remoto de playback via Spotify Web API exige conta Spotify Premium (403 PREMIUM_REQUIRED). Use os links diretos em 'open_urls' para abrir/controlar manualmente no app do Spotify.",
        };
      }

      if (isNoActiveDeviceError(err)) {
        const devicesRes = await this.getPlaybackDevices().catch(() => ({ devices: [] }));
        return {
          executed: false,
          action: options.action,
          no_active_device: true,
          available_devices: devicesRes.devices,
          message:
            "Nenhum dispositivo ativo do Spotify foi encontrado (404 NO_ACTIVE_DEVICE). Abra o Spotify em um aparelho ou informe um 'device_id' da lista 'available_devices'.",
        };
      }

      throw err;
    }
  }

  /**
   * Adiciona faixas à fila de reprodução do usuário com fallback para links diretos ou playlist temporária em contas Free.
   */
  public async addToQueue(options: AddToQueueOptions): Promise<AddToQueueResult> {
    const cleanedUris = options.uris.map(cleanTrackUri).filter(Boolean);
    if (cleanedUris.length === 0) {
      return {
        executed: true,
        queued_count: 0,
        queued_uris: [],
        message: "Nenhuma faixa válida informada para adicionar à fila.",
      };
    }

    const deviceParam = options.device_id
      ? `&device_id=${encodeURIComponent(options.device_id)}`
      : "";

    const queuedSoFar: string[] = [];

    try {
      for (const uri of cleanedUris) {
        await this.request(`/me/player/queue?uri=${encodeURIComponent(uri)}${deviceParam}`, {
          method: "POST",
        });
        queuedSoFar.push(uri);
      }

      return {
        executed: true,
        queued_count: queuedSoFar.length,
        queued_uris: queuedSoFar,
        ...(options.device_id ? { device_id: options.device_id } : {}),
        message: `${queuedSoFar.length} faixa(s) adicionada(s) à fila de reprodução do Spotify.`,
      };
    } catch (err) {
      if (isPremiumRequiredError(err)) {
        const openUrls = cleanedUris
          .map((uri) => spotifyUriToWebUrl(uri))
          .filter((u): u is string => Boolean(u));

        if (options.fallback_to_playlist || options.fallback_playlist_id) {
          let targetId: string;
          let targetName: string;
          let targetUrl: string;
          let created = false;

          if (options.fallback_playlist_id) {
            targetId = cleanPlaylistId(options.fallback_playlist_id);
            targetName = options.fallback_playlist_name?.trim() || "Playlist de Fila";
            targetUrl = `https://open.spotify.com/playlist/${targetId}`;
          } else {
            const desiredName = options.fallback_playlist_name?.trim() || "Fila Temporária (MCP)";
            const existingPlaylists = await this.listUserPlaylists(50);
            const matched = existingPlaylists.find(
              (p) => p.name.trim().toLowerCase() === desiredName.toLowerCase()
            );

            if (matched) {
              targetId = matched.id;
              targetName = matched.name;
              targetUrl = matched.url;
            } else {
              const newPlaylist = await this.createPlaylist(
                desiredName,
                "Fila temporária criada pelo mcp-spotify-curator (fallback para conta não-Premium).",
                false
              );
              targetId = newPlaylist.id;
              targetName = newPlaylist.name;
              targetUrl = newPlaylist.url;
              created = true;
            }
          }

          await this.addTracksToPlaylist(targetId, cleanedUris);

          return {
            executed: false,
            queued_count: 0,
            queued_uris: [],
            premium_required: true,
            fallback_applied: "playlist",
            fallback_playlist: {
              id: targetId,
              name: targetName,
              url: targetUrl,
              created,
              added_tracks: cleanedUris.length,
            },
            open_urls: openUrls,
            message: `A fila remota via API exige Spotify Premium. Como fallback, ${cleanedUris.length} faixa(s) foram adicionadas à playlist '${targetName}' (${targetUrl}) para você reproduzir manualmente.`,
          };
        }

        return {
          executed: false,
          queued_count: 0,
          queued_uris: [],
          premium_required: true,
          fallback_applied: "direct_links",
          open_urls: openUrls,
          message:
            "Adicionar faixas à fila via Spotify Web API exige conta Premium (403 PREMIUM_REQUIRED). Retornando links diretos em 'open_urls'; se quiser salvar em uma playlist para tocar em sequência, reexecute com 'fallback_to_playlist: true'.",
        };
      }

      if (isNoActiveDeviceError(err)) {
        const devicesRes = await this.getPlaybackDevices().catch(() => ({ devices: [] }));
        return {
          executed: false,
          queued_count: queuedSoFar.length,
          queued_uris: queuedSoFar,
          no_active_device: true,
          fallback_applied: "select_device",
          available_devices: devicesRes.devices,
          message:
            "Nenhum dispositivo ativo encontrado para enfileirar faixas (404 NO_ACTIVE_DEVICE). Abra o Spotify em um dispositivo ou informe um 'device_id' da lista 'available_devices'.",
        };
      }

      throw err;
    }
  }
}
