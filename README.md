# 🎧 mcp-spotify-curator

[![CI](https://github.com/luizGDpulz/mcp-spotify-curator/actions/workflows/ci.yml/badge.svg)](https://github.com/luizGDpulz/mcp-spotify-curator/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-green.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.0%2B-blue.svg)](https://www.typescriptlang.org/)
[![pnpm](https://img.shields.io/badge/maintained%20with-pnpm-cc00ff.svg)](https://pnpm.io/)
[![MCP Protocol](https://img.shields.io/badge/MCP-1.32.1-orange.svg)](https://modelcontextprotocol.io/)

> 🌐 **Language:** **English** | [Português (Brasil)](README.pt-BR.md)

A production-ready **Model Context Protocol (MCP)** server built with **TypeScript** that empowers AI assistants (**Google Antigravity**, Claude Desktop, Cursor, Windsurf, Cline, etc.) to manage, curate, analyze, and automate Spotify playlists with safety and precision.

Runs locally over **`stdio`**, ensuring minimal footprint (0% idle CPU, ~30–50MB RAM), local automatic safety backups before destructive actions, full compatibility with the updated Spotify Web API (`/items`), exponential backoff on Rate Limits (HTTP 429), and total privacy.

---

## 🏗️ Architecture

```mermaid
flowchart LR
    A["AI Assistant\n(Antigravity / Claude / Cursor)"] -- JSON-RPC (stdio) --> B["mcp-spotify-curator\n(TypeScript / Node.js)"]
    B -- OAuth 2.0 / REST --> C["Spotify Web API\n(v1/items, /me/tracks, /me/player)"]
    B -- Batch Audio Features --> E["ReccoBeats API\n(Primary BPM / Key / Energy)"]
    B -- BPM Fallback --> F["Deezer Public API\n(ISRC / Track Search)"]
    B -- Backups & Audio Cache --> D["Local Storage\n(~/.cache/mcp-spotify-curator)"]
```

---

## ✨ Key Features

* **🛡️ Safe by Design:** Automatic local JSON snapshots in `~/.cache/mcp-spotify-curator/backups` before any track overwriting or deletion, with one-command undo via `restore_playlist_backup`.
* **⚡ Modern Spotify API:** Fully migrated to Spotify's updated endpoints (`/items` and `/me/playlists`) to avoid legacy `403 Forbidden` errors.
* **🧹 Smart Deduplication:** Detects exact URI duplicates AND normalized `Title + Primary Artist` pairs (intelligently ignoring remaster suffixes like ` - Remastered 2011`).
* **🎵 Personal Musical Context:** Read-only access to user's Liked Songs, Top Artists/Tracks (short/medium/long term), playback history, and current player state.
* **🎛️ DJ Harmonic & Energy Sequencing:** Enriches playlists with BPM, Camelot Wheel (`1A`–`12B`), and energy via **ReccoBeats** (batch) + **Deezer** fallback + persistent local disk cache—no extra API keys required. Sequences tracks across `warmup_peak_cooldown`, `ramp_up`, `ramp_down`, and `harmonic_flow` curves with `dry_run` preview and automatic backups.
* **⏯️ Player & Queue Control (with Free Fallback):** Controls remote Spotify Connect playback (`play`, `pause`, `next`, `previous`), lists devices, and manages the queue. Gracefully degrades on non-Premium accounts (`403 PREMIUM_REQUIRED`) via direct `open.spotify.com` links, `currently-playing` fallback, and opt-in `fallback_to_playlist` queuing (`Fila Temporária (MCP)`).
* **🔁 Resilient:** Automatic token refreshing in-memory and exponential backoff retry on HTTP 429 Rate Limits.
* **🧩 MCP Native:** Exposes 21 Tools, 4 Resources (`spotify://me/*`), and 4 Curatorial Prompts.

---

## 🛠️ Exposed MCP Tools (21 Tools)

### 📂 Playlist Operations & Atomic Management
| Tool | Input Schema | Description |
| :--- | :--- | :--- |
| `list_user_playlists` | `{ limit?: number }` | List the authenticated user's playlists with IDs, track counts, and URLs. |
| `get_playlist_tracks` | `{ playlist_id: string }` | Fetch sanitized playlist tracks (`uri`, `name`, `artists`, `album`, `release_date`, `duration_ms`, `added_at`). |
| `search_spotify_tracks` | `{ queries: string[] }` | Search catalog by title/artist or advanced query filters (`artist:`, `year:`, `genre:`) and return URIs. |
| `create_playlist` | `{ name: string, description?: string, public?: boolean }` | Create a new empty playlist on the user's account and return its ID and URL. |
| `add_tracks_to_playlist` | `{ playlist_id: string, uris: string[], position?: number }` | Add tracks atomically at the end or specific index without overwriting existing tracks. |
| `remove_tracks_from_playlist` | `{ playlist_id: string, uris: string[] }` | Remove specific tracks by URI with automatic prior backup. |
| `update_playlist_tracks` | `{ playlist_id: string, uris: string[] }` | Replace entire playlist tracks with a new ordered list (with automatic backup and chunked batching). |

### 🪄 Smart Curation, Hygiene & Local Backups
| Tool | Input Schema | Description |
| :--- | :--- | :--- |
| `deduplicate_playlist` | `{ playlist_id: string, dry_run?: boolean, match_by?: "uri" \| "title_artist" }` | Detect and remove duplicate songs or duplicate remastered versions with safety backups. |
| `sort_playlist_by` | `{ playlist_id: string, criteria: "name" \| "artist" \| "album" \| "duration" \| "release_date" \| "added_at", order?: "asc" \| "desc" }` | Sort all playlist tracks by specified criteria and order. |
| `list_playlist_backups` | `{ playlist_id?: string }` | List local snapshot backups saved in `~/.cache/mcp-spotify-curator/backups`. |
| `restore_playlist_backup` | `{ playlist_id: string, backup_id?: string }` | Restore a playlist to an earlier snapshot from a local backup. |

### 🎧 User Musical Context
| Tool | Input Schema | Description |
| :--- | :--- | :--- |
| `get_user_saved_tracks` | `{ limit?: number, offset?: number }` | Retrieve user's Liked Songs library. |
| `get_user_top_items` | `{ type: "artists" \| "tracks", time_range?: "short_term" \| "medium_term" \| "long_term", limit?: number }` | Get user's top artists or tracks across ~4 weeks, ~6 months, or multiple years. |
| `get_recently_played` | `{ limit?: number }` | Fetch user's recent listening history. |
| `get_current_playback` | `{}` | Inspect the song currently playing on the user's Spotify device. |

### 🎛️ DJ Audio Analysis & Harmonic Sequencing
| Tool | Input Schema | Description |
| :--- | :--- | :--- |
| `analyze_playlist_audio_features` | `{ playlist_id: string, force_refresh?: boolean }` | Enrich tracks with BPM, Camelot Wheel (`1A`–`12B`), energy, danceability, and valence via ReccoBeats + Deezer fallback + local cache (`~/.cache/mcp-spotify-curator/audio-features-cache.json`). |
| `sequence_playlist_dj_set` | `{ playlist_id: string, profile?: "warmup_peak_cooldown" \| "ramp_up" \| "ramp_down" \| "harmonic_flow", dry_run?: boolean, start_track_uri?: string, force_refresh?: boolean }` | Reorder a playlist as a cohesive DJ set (Camelot compatibility + BPM direct/half-time/double-time + energy curve), preserving 100% of tracks with `dry_run` preview and automatic backup. |

### ⏯️ Player & Queue Control (Spotify Connect + Non-Premium Fallback)
| Tool | Input Schema | Description |
| :--- | :--- | :--- |
| `get_playback_devices` | `{}` | List available Spotify Connect devices (graceful informational fallback on Free accounts). |
| `get_playback_queue` | `{}` | View currently playing track and upcoming queue (falls back to `currently-playing` on Free accounts). |
| `control_playback` | `{ action: "play" \| "pause" \| "next" \| "previous", device_id?: string, context_uri?: string, uris?: string[], offset_position?: number, position_ms?: number }` | Control active Spotify playback. Returns `open_urls` on `403 PREMIUM_REQUIRED` or `available_devices` on `404 NO_ACTIVE_DEVICE`. |
| `add_to_queue` | `{ uris: string[], device_id?: string, fallback_to_playlist?: boolean, fallback_playlist_id?: string, fallback_playlist_name?: string }` | Queue tracks on the active Spotify device. On Free accounts, returns `open_urls` or saves tracks into a temporary playlist (`Fila Temporária (MCP)`) when `fallback_to_playlist=true`. |

> 💡 **Note on Player Control:** Active remote playback and queue modification require **Spotify Premium** and the `user-modify-playback-state` OAuth scope. If upgrading from `v1.1.0`, run `pnpm run auth:setup` once to grant the new scope. All playlist curation, DJ sequencing, and non-Premium fallbacks work seamlessly on Free accounts as well.

---

## 🧩 MCP Resources & Prompts

### Resources
* `spotify://me/playlists`: Summary list of current user's playlists.
* `spotify://me/top-artists`: User's top artists (medium term).
* `spotify://me/top-tracks`: User's top tracks (medium term).
* `spotify://playlists/{playlist_id}`: Detailed track listing for any specific playlist.

### Prompts
* `curate-genre-playlist`: Guided workflow to build a thematic or subgenre playlist tailored to the user's taste.
* `smooth-transition-sorter`: Analyzes BPM, Camelot keys, and energy, then reorders an existing playlist into a cohesive DJ-like progression (`sequence_playlist_dj_set`).
* `dj-set-builder`: Full DJ set workflow from audio analysis and `dry_run` transition preview to set ordering and optional player/queue playback.
* `clean-and-deduplicate`: Audits a playlist for duplicates, remasters, and cleans it up with backup confirmation.

---

## 📋 Prerequisites
* **Node.js** v20+ LTS
* **pnpm** (or npm / yarn)
* A Spotify account (Free or Premium)

---

## 🔑 Spotify Developer Setup (One-Time)

To connect the MCP server securely to your Spotify account via OAuth 2.0:

1. Go to the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) and sign in.
2. Click **Create app**.
3. Fill in the details:
   * **App name:** `MCP Spotify Curator`
   * **App description:** `Curator server for AI assistants`
   * **Redirect URIs:** Add exactly:
     * `http://127.0.0.1:8888/callback`
     *(Note: Do not use `localhost`; Spotify requires `127.0.0.1` for loopback addresses).*
   * **Which API/SDKs are you planning to use?:** Check **Web API**.
4. Accept the Developer Terms and click **Save**.
5. In your app's **Settings**:
   * Copy the **Client ID**.
   * Click **View client secret** and copy the **Client Secret**.

---

## ⚡ Installation & Setup

### 1. Clone & Install Dependencies

```bash
git clone https://github.com/luizGDpulz/mcp-spotify-curator.git
cd mcp-spotify-curator
pnpm install
```

### 2. Configure Environment

Copy the example environment file:

```bash
cp .env.example .env
```

Open `.env` and fill in your Spotify credentials:

```env
SPOTIFY_CLIENT_ID=your_client_id_here
SPOTIFY_CLIENT_SECRET=your_client_secret_here
```

### 3. Generate Refresh Token

Run the interactive setup script:

```bash
pnpm run auth:setup
```

1. The script will open your browser at `http://127.0.0.1:8888`.
2. Log in and click **Agree**.
3. The script automatically saves the `SPOTIFY_REFRESH_TOKEN` into your `.env` file!

> 💡 The server refreshes the access token silently every hour. If upgrading from `v1.1.0` and you want active playback/queue control (`user-modify-playback-state`), run `pnpm run auth:setup` once to update your refresh token.

### 4. Build

```bash
pnpm run build
```

---

## ⚙️ AI Client Configuration

### Google Antigravity (`~/.gemini/config/mcp_config.json`)

```json
{
  "mcpServers": {
    "spotify": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-spotify-curator/dist/index.js"]
    }
  }
}
```

### Claude Desktop (`claude_desktop_config.json`)

* **macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
* **Windows:** `%APPDATA%\Claude\claude_desktop_config.json`
* **Linux:** `~/.config/Claude/claude_desktop_config.json`

```json
{
  "mcpServers": {
    "spotify": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-spotify-curator/dist/index.js"]
    }
  }
}
```

### Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "spotify": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-spotify-curator/dist/index.js"]
    }
  }
}
```

### Windsurf (`~/.codeium/windsurf/mcp_config.json`)

```json
{
  "mcpServers": {
    "spotify": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-spotify-curator/dist/index.js"]
    }
  }
}
```

---

## 💬 Example AI Prompts

* *"List all my Spotify playlists with track counts."*
* *"Add 'Resonance - HOME' and 'Midnight City - M83' to the top of my 'Cyberpunk Focus' playlist."*
* *"Analyze my top artists from the last 6 months and create a brand-new playlist inspired by them."*
* *"Check for duplicate tracks or repeated remastered versions in my 'Favorites' playlist and clean them up."*
* *"Analyze the BPM and Camelot keys of my 'Workout' playlist, preview a `warmup_peak_cooldown` DJ set with `dry_run`, and then apply the new order."*
* *"Reorder my 'Workout' playlist to create a smooth progression from warmup to peak energy and cooldown."*
* *"Add 'Blinding Lights' and 'After Hours' to my playback queue (or save them to my temporary queue playlist if my account is Free)."*
* *"Skip to the next track or pause playback on my computer."*
* *"Undo the last modification to my playlist by restoring the latest local backup snapshot."*

---

## 🛠️ Development Scripts

* `pnpm run build`: Compile TypeScript to `dist/`.
* `pnpm run start`: Launch the MCP stdio server.
* `pnpm run auth:setup`: Run the OAuth 2.0 authorization helper.
* `pnpm run typecheck`: Static TypeScript validation.
* `pnpm test`: Run automated unit and MCP integration tests with Node.js native test runner.

---

## 🤝 Contributing

Contributions are very welcome! Please read our [Contributing Guidelines](CONTRIBUTING.md) and check out open issues.

---

## 📄 License

Distributed under the [MIT License](LICENSE).
