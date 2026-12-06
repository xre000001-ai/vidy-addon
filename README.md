# Vidy Addon

Stremio / Nuvio compatible **stream-only** multi-source add-on (`tt…` and `tmdb…` IDs) resolving direct CDN/HLS/MKV links with per-source filtering, bounded latency, and background-indexed catalogs.

## Capabilities

- **29 Individually Configurable Sources** — Vidy (9 adaptive servers), MovieBox (`nx`), CineJoy (`cj`, 4 HLS fleets: Light, Nebula, Sirius, Polaris), DeadToons (`dt`), MLSBD (`mls`), MovieLinkBD (`mlb`), HDHub4u (`hd`), HindMovie (`hm`), Movies4u (`m4u`), SkyMoviesHD (`sky`), MultiMovies (`mm`), ToonWorld (`tw`), RareToons (`rt`), AniZone (`az`), Vidsrc (`vsp`), AsianTV (`ott`), and remote Nexa / Texa / Lexa providers (`p4u`, `nm`, `vn`, `ap`, `ra`, `ak`, `bb`, `kh`, `as`, `mr`, `cn`, `vg`, `fl`).
- **Sharded Background Indexers** — Scheduled GitHub Actions workflows maintain immutable data-branch snapshots for DeadToons (`deadtoons-index`), MLSBD (`mls-index-sandbox-data`), and MovieLinkBD (`movielinkbd-index`) with zero foreground scraping overhead on indexed hits.
- **Unified Card Layout & Subtitle Preservation** — Consistent `▥ <Quality> ▥` / `⧉ Title | Year |` / `⏣ SxE • Episode` / `⌘ Source ⌗ Audio • Server` cards, 720p+ quality floor, native ISO-639-2 subtitle track retention (`az`, `mm`, `vl`, `cj`), and per-source quality/language/server chips via `/configure`.
- **Bounded Latency & Self-Healing Pools** — Strict foreground cutoffs (`SCUT` / `SDL_MS`), source-isolated proxy pools with verified vs. seeded distinction and two-failure cooldowns, and short-TTL partial response self-healing.

## Repository Structure

```text
├── server.js                  # Main HTTP server, source resolvers, formatters, and relay routes
├── config.html                # Interactive configuration UI (/configure)
├── config.test.js             # JSDOM configuration & URL serialization test suite
├── dti/ & dt_index.json       # Bundled cold-start DeadToons index shards
├── nexa*.{js,mjs,wasm}        # Local & remote Nexa runtime / WASM / browser helpers
├── tools/
│   ├── deadtoons-index/       # 16-shard DeadToons catalog/slice/publish indexer & runtime
│   ├── mls-index-lab/         # MLSBD WordPress/SaveLinks indexer, mirrors resolver & runtime lookup
│   ├── mlbd-index/            # MovieLinkBD indexer & direct-mirror tests
│   ├── cinejoy-source/        # CineJoy adaptive HLS source & pool manager
│   ├── vidy-runtime/          # Vidy native server pool & stream extraction runtime
│   ├── hdhub/                 # HDHub4u fixtures & unit tests
│   ├── source-review-tests/   # Offline behavioral unit tests (DT, HD, M4U, TD, MoviesHunt)
│   ├── card-text-tests/       # Card formatting, unification, and remote adapter tests
│   ├── cinejoy-tests/         # CineJoy config, route, manifest, and pool tests
│   ├── stream-tests/          # Scheduler, HindMovie budget, AniZone, MultiMovies & pool tests
│   └── vidy-tests/            # Vidy runtime unit tests
└── .github/workflows/         # Offline regression CI + scheduled index refresh workflows
```

## Endpoints

| Route | Purpose |
|---|---|
| `/` · `/config` · `/configure` | Interactive add-on configuration page |
| `/manifest.json` · `/cfg/:cfg/manifest.json` | Stremio stream-only add-on manifest |
| `/stream/:type/:id.json` | Stream lookup (`movie` or `series`, `tt…` or `tmdb…`, `:s:e` for episodes) |
| `/_health` · `/_pool` · `/_log` · `/_servers` | Operational health, proxy pool telemetry, and server scores |

## Development & Testing

```bash
# Install dependencies (without browser downloads for offline testing)
npm ci --ignore-scripts --include=dev

# Run the complete offline verification suite (syntax, decrypt selftest, DOM, and all unit suites)
npm test

# Run individual offline test suites
npm run test:syntax
npm run test:dom
npm run test:hdhub
npm run test:streams
npm run test:mls
npm run test:mlbd

# Start the server locally
PORT=7000 npm start

# Run live integration smoke checks against a running local server on 127.0.0.1:7000
npm run test:live
```

## Deployment

See [`DEPLOY.md`](./DEPLOY.md) and [`deploy.sh`](./deploy.sh) for production deployment instructions.
