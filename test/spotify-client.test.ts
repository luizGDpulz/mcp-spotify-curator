import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { SpotifyClient } from "../src/spotify.js";

describe("SpotifyClient: API Integration, Backups, Curation & Resilience", () => {
  let tmpBackupDir: string;
  let client: SpotifyClient;
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    tmpBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-spotify-test-"));
    originalFetch = globalThis.fetch;

    client = new SpotifyClient({
      clientId: "mock_client_id",
      clientSecret: "mock_client_secret",
      refreshToken: "mock_refresh_token",
      backupDir: tmpBackupDir,
      maxRetries: 2,
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    fs.rmSync(tmpBackupDir, { recursive: true, force: true });
  });

  function setupMockFetch(
    routeHandler?: (url: string, options?: RequestInit) => Response | Promise<Response> | null
  ) {
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === "string" ? input : input.toString();

      // OAuth token refresh endpoint
      if (urlStr.includes("accounts.spotify.com/api/token")) {
        return new Response(
          JSON.stringify({
            access_token: "mock_access_token",
            token_type: "Bearer",
            expires_in: 3600,
            scope: "playlist-read-private playlist-modify-private",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (routeHandler) {
        const custom = await routeHandler(urlStr, init);
        if (custom) return custom;
      }

      return new Response(JSON.stringify({ error: { message: "Not found" } }), { status: 404 });
    };
  }

  it("should list user playlists supporting both updated items.total and legacy tracks.total schemas", async () => {
    setupMockFetch((url) => {
      if (url.includes("/v1/me/playlists")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "playlist_modern",
                name: "Modern API Playlist",
                description: "Uses items.total",
                items: { total: 42 },
                public: true,
                collaborative: false,
                owner: { display_name: "Luiz" },
              },
              {
                id: "playlist_legacy",
                name: "Legacy API Playlist",
                description: null,
                tracks: { total: 15 },
                public: false,
                collaborative: true,
                owner: { id: "user_legacy" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return null;
    });

    const playlists = await client.listUserPlaylists(10);
    assert.equal(playlists.length, 2);
    assert.equal(playlists[0].id, "playlist_modern");
    assert.equal(playlists[0].total_tracks, 42);
    assert.equal(playlists[1].id, "playlist_legacy");
    assert.equal(playlists[1].total_tracks, 15);
  });

  it("should add tracks atomically using POST /items", async () => {
    let capturedBody: { uris: string[]; position?: number } | null = null;

    setupMockFetch((url, init) => {
      if (url.includes("/v1/playlists/pl_123/items") && init?.method === "POST") {
        capturedBody = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ snapshot_id: "snap_add_1" }), { status: 201 });
      }
      return null;
    });

    const result = await client.addTracksToPlaylist("pl_123", ["track_1", "track_2"], 0);
    assert.equal(result.success, true);
    assert.equal(result.added_tracks, 2);
    assert.equal(result.position, 0);
    assert.deepEqual(capturedBody?.uris, ["spotify:track:track_1", "spotify:track:track_2"]);
    assert.equal(capturedBody?.position, 0);
  });

  it("should remove tracks atomically using DELETE /items and create a safety backup", async () => {
    let capturedDeleteBody: { items: Array<{ uri: string }> } | null = null;

    setupMockFetch((url, init) => {
      // 1. Initial track fetch for backup
      if (url.includes("/v1/playlists/pl_123/items") && (!init?.method || init.method === "GET")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                item: {
                  uri: "spotify:track:to_remove",
                  name: "Song to Remove",
                  artists: [{ name: "Artist" }],
                },
              },
            ],
            total: 1,
            next: null,
          }),
          { status: 200 }
        );
      }

      // 2. DELETE request
      if (url.includes("/v1/playlists/pl_123/items") && init?.method === "DELETE") {
        capturedDeleteBody = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ snapshot_id: "snap_del_1" }), { status: 200 });
      }
      return null;
    });

    const result = await client.removeTracksFromPlaylist("pl_123", ["to_remove"]);
    assert.equal(result.success, true);
    assert.equal(result.removed_uris_count, 1);
    assert.ok(result.backup_id);
    assert.deepEqual(capturedDeleteBody?.items, [{ uri: "spotify:track:to_remove" }]);

    // Verify local backup file exists and matches
    const backups = client.listPlaylistBackups("pl_123");
    assert.equal(backups.length, 1);
    assert.equal(backups[0].total_tracks, 1);
  });

  it("should deduplicate tracks by title + artist and restore from backup successfully", async () => {
    let updatedUris: string[] | null = null;

    setupMockFetch((url, init) => {
      if (url.includes("/v1/playlists/pl_dedup/items")) {
        if (!init?.method || init.method === "GET") {
          return new Response(
            JSON.stringify({
              items: [
                {
                  item: {
                    uri: "spotify:track:orig",
                    name: "Time",
                    artists: [{ name: "Pink Floyd" }],
                  },
                },
                {
                  item: {
                    uri: "spotify:track:remaster",
                    name: "Time - 2011 Remastered",
                    artists: [{ name: "Pink Floyd" }],
                  },
                },
                {
                  item: {
                    uri: "spotify:track:another",
                    name: "Money",
                    artists: [{ name: "Pink Floyd" }],
                  },
                },
              ],
              total: 3,
              next: null,
            }),
            { status: 200 }
          );
        }

        if (init?.method === "PUT") {
          updatedUris = JSON.parse(String(init.body)).uris;
          return new Response(JSON.stringify({ snapshot_id: "snap_dedup" }), { status: 200 });
        }
      }
      return null;
    });

    const dedup = await client.deduplicatePlaylist("pl_dedup", {
      dryRun: false,
      matchBy: "title_artist",
    });

    assert.equal(dedup.original_count, 3);
    assert.equal(dedup.unique_count, 2);
    assert.equal(dedup.removed_count, 1);
    assert.equal(dedup.duplicates[0].uri, "spotify:track:remaster");
    assert.deepEqual(updatedUris, ["spotify:track:orig", "spotify:track:another"]);

    // Test restoring from the auto-created backup
    const restored = await client.restorePlaylistBackup("pl_dedup", dedup.backup_id);
    assert.equal(restored.success, true);
    assert.equal(restored.restored_tracks, 3);
    assert.deepEqual(updatedUris, [
      "spotify:track:orig",
      "spotify:track:remaster",
      "spotify:track:another",
    ]);
  });

  it("should handle HTTP 429 Rate Limits by parsing Retry-After header and retrying", async () => {
    let attempt = 0;

    setupMockFetch((url) => {
      if (url.includes("/v1/me/playlists")) {
        attempt++;
        if (attempt === 1) {
          return new Response("Too Many Requests", {
            status: 429,
            headers: { "Retry-After": "0" },
          });
        }
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      return null;
    });

    const result = await client.listUserPlaylists(10);
    assert.equal(attempt, 2);
    assert.deepEqual(result, []);
  });

  it("should append a clear OAuth permission guidance hint when personal endpoints return HTTP 403", async () => {
    setupMockFetch((url) => {
      if (url.includes("/v1/me/player/recently-played")) {
        return new Response(
          JSON.stringify({ error: { message: "Insufficient client scope" } }),
          { status: 403 }
        );
      }
      return null;
    });

    await assert.rejects(
      async () => {
        await client.getRecentlyPlayed(10);
      },
      (err: Error) => {
        return err.message.includes("pnpm run auth:setup");
      }
    );
  });

  it("should list playback devices for Premium and degrade gracefully on Free 403 PREMIUM_REQUIRED", async () => {
    let returnPremiumError = false;

    setupMockFetch((url) => {
      if (url.includes("/v1/me/player/devices")) {
        if (returnPremiumError) {
          return new Response(
            JSON.stringify({
              error: {
                status: 403,
                message: "Player command failed: Premium required",
                reason: "PREMIUM_REQUIRED",
              },
            }),
            { status: 403 }
          );
        }
        return new Response(
          JSON.stringify({
            devices: [
              {
                id: "dev_pc_1",
                is_active: true,
                is_private_session: false,
                is_restricted: false,
                name: "Desktop Ubuntu",
                type: "Computer",
                volume_percent: 80,
              },
            ],
          }),
          { status: 200 }
        );
      }
      return null;
    });

    const premiumRes = await client.getPlaybackDevices();
    assert.equal(premiumRes.devices.length, 1);
    assert.equal(premiumRes.devices[0].id, "dev_pc_1");
    assert.equal(premiumRes.premium_required, undefined);

    returnPremiumError = true;
    const freeRes = await client.getPlaybackDevices();
    assert.deepEqual(freeRes.devices, []);
    assert.equal(freeRes.premium_required, true);
    assert.equal(freeRes.fallback_applied, "open_spotify_app");
  });

  it("should read playback queue for Premium and fall back to currently-playing on Free", async () => {
    let isFree = false;

    setupMockFetch((url) => {
      if (url.includes("/v1/me/player/queue")) {
        if (isFree) {
          return new Response(
            JSON.stringify({
              error: { message: "Premium required", reason: "PREMIUM_REQUIRED" },
            }),
            { status: 403 }
          );
        }
        return new Response(
          JSON.stringify({
            currently_playing: {
              uri: "spotify:track:now1",
              name: "Now Playing",
              artists: [{ name: "Artist A" }],
            },
            queue: [
              {
                uri: "spotify:track:next1",
                name: "Up Next",
                artists: [{ name: "Artist B" }],
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/v1/me/player/currently-playing")) {
        return new Response(
          JSON.stringify({
            is_playing: true,
            item: {
              uri: "spotify:track:now_free",
              name: "Free Current Song",
              artists: [{ name: "Artist C" }],
            },
          }),
          { status: 200 }
        );
      }
      return null;
    });

    const premiumQueue = await client.getPlaybackQueue();
    assert.equal(premiumQueue.currently_playing?.uri, "spotify:track:now1");
    assert.equal(premiumQueue.queue.length, 1);
    assert.equal(premiumQueue.queue[0].uri, "spotify:track:next1");

    isFree = true;
    const freeQueue = await client.getPlaybackQueue();
    assert.equal(freeQueue.premium_required, true);
    assert.equal(freeQueue.fallback_applied, "currently_playing_only");
    assert.equal(freeQueue.currently_playing?.uri, "spotify:track:now_free");
    assert.deepEqual(freeQueue.queue, []);
  });

  it("should control playback (play/resume/pause/next/previous) and validate conflicting targets", async () => {
    const calls: Array<{ method: string; url: string; body: string | null }> = [];

    setupMockFetch((url, init) => {
      if (url.includes("/v1/me/player/")) {
        calls.push({
          method: init?.method || "GET",
          url,
          body: init?.body ? String(init.body) : null,
        });
        return new Response(null, { status: 204 });
      }
      return null;
    });

    const playContext = await client.controlPlayback({
      action: "play",
      context_uri: "https://open.spotify.com/playlist/pl_abc123",
      offset_position: 2,
      device_id: "dev_1",
    });
    assert.equal(playContext.executed, true);
    assert.equal(calls[0].method, "PUT");
    assert.ok(calls[0].url.includes("/me/player/play?device_id=dev_1"));
    assert.deepEqual(JSON.parse(calls[0].body!), {
      context_uri: "spotify:playlist:pl_abc123",
      offset: { position: 2 },
    });

    const resume = await client.controlPlayback({ action: "play" });
    assert.equal(resume.executed, true);
    assert.equal(calls[1].body, null);

    const resumeWithIgnoredOffset = await client.controlPlayback({
      action: "play",
      offset_position: 3,
    });
    assert.equal(resumeWithIgnoredOffset.executed, true);
    assert.equal(calls[2].body, null);

    await client.controlPlayback({ action: "pause" });
    await client.controlPlayback({ action: "next" });
    await client.controlPlayback({ action: "previous" });
    assert.equal(calls[3].method, "PUT");
    assert.ok(calls[3].url.includes("/me/player/pause"));
    assert.equal(calls[4].method, "POST");
    assert.ok(calls[4].url.includes("/me/player/next"));
    assert.equal(calls[5].method, "POST");
    assert.ok(calls[5].url.includes("/me/player/previous"));

    await assert.rejects(
      async () => {
        await client.controlPlayback({
          action: "play",
          context_uri: "spotify:playlist:pl1",
          uris: ["spotify:track:t1"],
        });
      },
      (err: Error) => err.message.includes("context_uri") && err.message.includes("uris")
    );
  });

  it("should handle Free 403 PREMIUM_REQUIRED and 404 NO_ACTIVE_DEVICE in controlPlayback without auth hint", async () => {
    let mode: "free" | "no_device" = "free";

    setupMockFetch((url) => {
      if (url.includes("/v1/me/player/play")) {
        if (mode === "free") {
          return new Response(
            JSON.stringify({
              error: {
                status: 403,
                message: "Player command failed: Premium required",
                reason: "PREMIUM_REQUIRED",
              },
            }),
            { status: 403 }
          );
        }
        return new Response(
          JSON.stringify({
            error: {
              status: 404,
              message: "Player command failed: No active device found",
              reason: "NO_ACTIVE_DEVICE",
            },
          }),
          { status: 404 }
        );
      }

      if (url.includes("/v1/me/player/currently-playing")) {
        return new Response(
          JSON.stringify({
            is_playing: false,
            item: {
              uri: "spotify:track:playing_now",
              name: "Playing Now",
              artists: [{ name: "Artist" }],
            },
          }),
          { status: 200 }
        );
      }

      if (url.includes("/v1/me/player/devices")) {
        return new Response(
          JSON.stringify({
            devices: [
              {
                id: "phone_1",
                is_active: false,
                is_private_session: false,
                is_restricted: false,
                name: "iPhone",
                type: "Smartphone",
                volume_percent: 50,
              },
            ],
          }),
          { status: 200 }
        );
      }

      return null;
    });

    const freeRes = await client.controlPlayback({
      action: "play",
      uris: ["track_xyz"],
    });
    assert.equal(freeRes.executed, false);
    assert.equal(freeRes.premium_required, true);
    assert.deepEqual(freeRes.open_urls, ["https://open.spotify.com/track/track_xyz"]);
    assert.equal(freeRes.message.includes("auth:setup"), false);

    mode = "no_device";
    const noDeviceRes = await client.controlPlayback({ action: "play" });
    assert.equal(noDeviceRes.executed, false);
    assert.equal(noDeviceRes.no_active_device, true);
    assert.equal(noDeviceRes.available_devices?.length, 1);
    assert.equal(noDeviceRes.available_devices?.[0].id, "phone_1");
  });

  it("should add tracks to queue for Premium and apply direct_links or playlist fallbacks for Free", async () => {
    let scenario: "premium" | "free" | "no_device" = "premium";
    let existingPlaylists: Array<{
      id: string;
      name: string;
      description: string | null;
      items: { total: number };
      public: boolean;
      collaborative: boolean;
      owner: { display_name: string };
      external_urls: { spotify: string };
    }> = [];
    const addedToPlaylists: Array<{ playlistId: string; uris: string[] }> = [];
    const queuedUrls: string[] = [];

    setupMockFetch((url, init) => {
      if (url.includes("/v1/me/player/queue")) {
        if (scenario === "free") {
          return new Response(
            JSON.stringify({
              error: { message: "Premium required", reason: "PREMIUM_REQUIRED" },
            }),
            { status: 403 }
          );
        }
        if (scenario === "no_device") {
          return new Response(
            JSON.stringify({
              error: { message: "No active device", reason: "NO_ACTIVE_DEVICE" },
            }),
            { status: 404 }
          );
        }
        queuedUrls.push(url);
        return new Response(null, { status: 204 });
      }

      if (url.includes("/v1/me/player/devices")) {
        return new Response(JSON.stringify({ devices: [] }), { status: 200 });
      }

      if (url.includes("/v1/me/playlists") && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ items: existingPlaylists }), { status: 200 });
      }

      if (url.includes("/v1/me/playlists") && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        return new Response(
          JSON.stringify({
            id: "pl_temp_created",
            name: body.name,
            description: body.description,
            uri: "spotify:playlist:pl_temp_created",
            external_urls: { spotify: "https://open.spotify.com/playlist/pl_temp_created" },
          }),
          { status: 201 }
        );
      }

      const itemsMatch = url.match(/\/v1\/playlists\/([^/]+)\/items/);
      if (itemsMatch && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        addedToPlaylists.push({ playlistId: itemsMatch[1], uris: body.uris });
        return new Response(JSON.stringify({ snapshot_id: "snap_q" }), { status: 201 });
      }

      return null;
    });

    // 1. Premium multi-track queue
    const premiumRes = await client.addToQueue({
      uris: ["track_1", "spotify:track:track_2"],
      device_id: "dev_pc",
    });
    assert.equal(premiumRes.executed, true);
    assert.equal(premiumRes.queued_count, 2);
    assert.equal(queuedUrls.length, 2);
    assert.ok(queuedUrls[0].includes("uri=spotify%3Atrack%3Atrack_1"));
    assert.ok(queuedUrls[0].includes("device_id=dev_pc"));

    // 2. Free default -> direct_links
    scenario = "free";
    const freeDirect = await client.addToQueue({ uris: ["track_1", "track_2"] });
    assert.equal(freeDirect.executed, false);
    assert.equal(freeDirect.premium_required, true);
    assert.equal(freeDirect.fallback_applied, "direct_links");
    assert.deepEqual(freeDirect.open_urls, [
      "https://open.spotify.com/track/track_1",
      "https://open.spotify.com/track/track_2",
    ]);

    // 3. Free with fallback_to_playlist=true creating new "Fila Temporária (MCP)"
    const freeCreatePlaylist = await client.addToQueue({
      uris: ["track_1"],
      fallback_to_playlist: true,
    });
    assert.equal(freeCreatePlaylist.fallback_applied, "playlist");
    assert.equal(freeCreatePlaylist.fallback_playlist?.created, true);
    assert.equal(freeCreatePlaylist.fallback_playlist?.id, "pl_temp_created");
    assert.equal(freeCreatePlaylist.fallback_playlist?.name, "Fila Temporária (MCP)");
    assert.deepEqual(addedToPlaylists[0], {
      playlistId: "pl_temp_created",
      uris: ["spotify:track:track_1"],
    });

    // 4. Free with fallback_to_playlist=true reusing existing playlist
    existingPlaylists = [
      {
        id: "pl_existing_queue",
        name: "Fila Temporária (MCP)",
        description: null,
        items: { total: 3 },
        public: false,
        collaborative: false,
        owner: { display_name: "Luiz" },
        external_urls: { spotify: "https://open.spotify.com/playlist/pl_existing_queue" },
      },
    ];
    const freeReusePlaylist = await client.addToQueue({
      uris: ["track_2"],
      fallback_to_playlist: true,
    });
    assert.equal(freeReusePlaylist.fallback_applied, "playlist");
    assert.equal(freeReusePlaylist.fallback_playlist?.created, false);
    assert.equal(freeReusePlaylist.fallback_playlist?.id, "pl_existing_queue");
    assert.deepEqual(addedToPlaylists[1], {
      playlistId: "pl_existing_queue",
      uris: ["spotify:track:track_2"],
    });

    // 5. Free with explicit fallback_playlist_id
    const freeExplicitPlaylist = await client.addToQueue({
      uris: ["track_3"],
      fallback_playlist_id: "spotify:playlist:pl_custom_99",
    });
    assert.equal(freeExplicitPlaylist.fallback_applied, "playlist");
    assert.equal(freeExplicitPlaylist.fallback_playlist?.created, false);
    assert.equal(freeExplicitPlaylist.fallback_playlist?.id, "pl_custom_99");
    assert.deepEqual(addedToPlaylists[2], {
      playlistId: "pl_custom_99",
      uris: ["spotify:track:track_3"],
    });

    // 6. No active device fallback
    scenario = "no_device";
    const noDevice = await client.addToQueue({ uris: ["track_1"] });
    assert.equal(noDevice.executed, false);
    assert.equal(noDevice.no_active_device, true);
    assert.equal(noDevice.fallback_applied, "select_device");
  });
});
