import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { server } from "../src/index.js";

describe("MCP Server Integration: Tools, Schemas, Resources & Prompts", () => {
  let client: Client;
  let tmpBackupDir: string;

  before(async () => {
    tmpBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-server-test-"));
    process.env.SPOTIFY_CLIENT_ID ??= "mock_client_id";
    process.env.SPOTIFY_CLIENT_SECRET ??= "mock_client_secret";
    process.env.SPOTIFY_REFRESH_TOKEN ??= "mock_refresh_token";
    process.env.SPOTIFY_BACKUP_DIR ??= tmpBackupDir;

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "mcp-test-runner", version: "1.0.0" }, { capabilities: {} });
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  });

  after(async () => {
    await client.close();
    fs.rmSync(tmpBackupDir, { recursive: true, force: true });
  });

  it("should register all 21 expected MCP tools with valid schemas", async () => {
    const result = await client.listTools();
    const toolNames = result.tools.map((t) => t.name);

    assert.equal(toolNames.length, 21);

    const expectedTools = [
      "list_user_playlists",
      "get_playlist_tracks",
      "search_spotify_tracks",
      "create_playlist",
      "update_playlist_tracks",
      "add_tracks_to_playlist",
      "remove_tracks_from_playlist",
      "deduplicate_playlist",
      "sort_playlist_by",
      "analyze_playlist_audio_features",
      "sequence_playlist_dj_set",
      "list_playlist_backups",
      "restore_playlist_backup",
      "get_user_saved_tracks",
      "get_user_top_items",
      "get_recently_played",
      "get_current_playback",
      "get_playback_devices",
      "get_playback_queue",
      "control_playback",
      "add_to_queue",
    ];

    for (const expected of expectedTools) {
      assert.ok(toolNames.includes(expected), `Missing tool: ${expected}`);
      const tool = result.tools.find((t) => t.name === expected);
      assert.ok(tool?.description, `Tool ${expected} must have a description`);
      assert.equal(tool?.inputSchema.type, "object", `Tool ${expected} must have an object schema`);
    }
  });

  it("should register MCP resources with correct URIs", async () => {
    const result = await client.listResources();
    const uris = result.resources.map((r) => r.uri);

    assert.ok(uris.includes("spotify://me/playlists"));
    assert.ok(uris.includes("spotify://me/top-artists"));
    assert.ok(uris.includes("spotify://me/top-tracks"));
  });

  it("should register all 4 MCP prompts with guidance workflows", async () => {
    const result = await client.listPrompts();
    const promptNames = result.prompts.map((p) => p.name);

    assert.equal(promptNames.length, 4);
    assert.ok(promptNames.includes("curate-genre-playlist"));
    assert.ok(promptNames.includes("smooth-transition-sorter"));
    assert.ok(promptNames.includes("clean-and-deduplicate"));
    assert.ok(promptNames.includes("dj-set-builder"));
  });

  it("should execute list_playlist_backups tool and return structured content", async () => {
    const response = await client.callTool({
      name: "list_playlist_backups",
      arguments: {},
    });

    assert.ok(Array.isArray(response.content));
    assert.equal(response.content[0].type, "text");
    const parsed = JSON.parse(response.content[0].text);
    assert.ok(Array.isArray(parsed));
  });

  it("should return an error response when arguments violate Zod schema constraints", async () => {
    const sortResponse = await client.callTool({
      name: "sort_playlist_by",
      arguments: {
        playlist_id: "pl_test",
        criteria: "invalid_criteria", // Enum violation
      },
    });

    assert.equal(sortResponse.isError, true);
    assert.ok(sortResponse.content.length > 0);

    const controlResponse = await client.callTool({
      name: "control_playback",
      arguments: {
        action: "rewind_tape", // Enum violation
      },
    });

    assert.equal(controlResponse.isError, true);
    assert.ok(controlResponse.content.length > 0);

    const djResponse = await client.callTool({
      name: "sequence_playlist_dj_set",
      arguments: {
        playlist_id: "pl_test",
        profile: "random_chaos", // Enum violation
      },
    });

    assert.equal(djResponse.isError, true);
    assert.ok(djResponse.content.length > 0);
  });
});
