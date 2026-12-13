# Changelog

Todas as alterações notáveis deste projeto são documentadas neste arquivo.
O formato é baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e este projeto adere ao [Versionamento Semântico](https://semver.org/lang/pt-BR/).

---

## [Não lançado]

### 🚀 Adicionado
- **Enriquecimento Acústico Externo (`AudioFeaturesClient`):** Consulta em lote (até 40 IDs) via **ReccoBeats API**, fallback automático via **Deezer Public API** (ISRC e busca artista + título) e cache local persistente em `~/.cache/mcp-spotify-curator/audio-features-cache.json` (#1).
- **Mapeamento Camelot Wheel:** Conversão determinística de Pitch Class (`0`–`11`) e Mode (`0`/`1`) para notação Camelot (`1A`–`12B`) e tonalidade musical (#1).
- **Motor de Sequenciamento DJ (`sequenceDjSet`):** Ordenação harmônica e energética suportando perfis `warmup_peak_cooldown`, `ramp_up`, `ramp_down` e `harmonic_flow`, detecção de *half-time*/*double-time* no BPM, fixação de faixa de abertura (`start_track_uri`) e preservação de 100% das faixas originais (#2).
- **Controle de Player & Fila com Fallback Free:** Novas ferramentas `get_playback_devices`, `get_playback_queue`, `control_playback` e `add_to_queue` com tratamento gracioso de `403 PREMIUM_REQUIRED` (`open_urls`, leitura via `currently-playing` e modo opt-in `fallback_to_playlist` → `"Fila Temporária (MCP)"`) e `404 NO_ACTIVE_DEVICE` (#3).
- **Escopo OAuth de Controle de Playback:** Adição de `user-modify-playback-state` no assistente `pnpm run auth:setup` (#3).
- **Novas Tools e Prompt MCP:** Exposição de `analyze_playlist_audio_features`, `sequence_playlist_dj_set`, `get_playback_devices`, `get_playback_queue`, `control_playback` e `add_to_queue` (totalizando 21 tools) além do prompt `dj-set-builder` (#4).

### 🛠️ Modificado
- Extração de `external_ids.isrc`, `extractTrackId` e `spotifyUriToWebUrl` nas operações de faixas do `SpotifyClient` (#1).
- Prompt `smooth-transition-sorter` atualizado para utilizar análise acústica e sequenciamento DJ real (#4).
- Documentação bilíngue (`README.md` e `README.pt-BR.md`) atualizada com arquitetura ReccoBeats/Deezer, catálogo de 21 tools e guia do fallback não-Premium (#4).

### 🐛 Corrigido
- Isolamento dos testes de integração MCP (`test/mcp-server.test.ts`) com variáveis de ambiente mock e diretório temporário para execução limpa em ambientes sem `.env` local (#4).
- Proteção em `controlPlayback` para não enviar `offset` ao endpoint `/me/player/play` quando nenhum `context_uri` ou `uris` for informado (#3).

---

## [1.1.0] - 2026-10-21

### 🚀 Adicionado
- Operações atômicas em playlists (`add_tracks_to_playlist`, `remove_tracks_from_playlist`).
- Backups locais automáticos em JSON (`~/.cache/mcp-spotify-curator/backups`) com restauração via `list_playlist_backups` e `restore_playlist_backup`.
- Curadoria inteligente com `deduplicate_playlist` (detecção de remasters normalizados) e `sort_playlist_by`.
- Contexto musical pessoal (`get_user_saved_tracks`, `get_user_top_items`, `get_recently_played`, `get_current_playback`).
- MCP Resources (`spotify://me/*`, `spotify://playlists/{playlist_id}`) e Prompts (`curate-genre-playlist`, `smooth-transition-sorter`, `clean-and-deduplicate`).
- Suíte automatizada via `node:test` + `InMemoryTransport` e pipeline de CI no GitHub Actions.

---

## [1.0.0] - 2026-10-06

### 🚀 Adicionado
- Lançamento inicial do servidor MCP `stdio` para Spotify em TypeScript (`list_user_playlists`, `get_playlist_tracks`, `search_spotify_tracks`, `create_playlist`, `update_playlist_tracks`).
- Fluxo OAuth 2.0 interativo (`pnpm run auth:setup`) e renovação silenciosa de token em memória.
- Suporte aos endpoints atualizados da Spotify Web API (`/items`) e backoff em Rate Limits (`429`).

[Não lançado]: https://github.com/luizGDpulz/mcp-spotify-curator/compare/0862d3b...HEAD
[1.1.0]: https://github.com/luizGDpulz/mcp-spotify-curator/compare/b557b22...0862d3b
[1.0.0]: https://github.com/luizGDpulz/mcp-spotify-curator/commits/b557b22
