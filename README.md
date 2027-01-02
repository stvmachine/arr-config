# Estebarr — my Plex container

[![Check running](https://github.com/stvmachine/estebarr/actions/workflows/check_running.yml/badge.svg)](https://github.com/stvmachine/estebarr/actions/workflows/check_running.yml)

This repository

- [Sonarr](https://sonarr.tv/) is an application to manage TV shows. It is capable of keeping track
  of what you'd like to watch, at what quality, in which language and more, and can find a place to
  download this if connected to Prowlarr and qBittorrent. It can also reorganize the media you
  already own in order to create a more uniformly formatted collection.
- [Radarr](https://radarr.video/) is like Sonarr, but for movies.
- [Readarr](https://readarr.com/) is like Sonarr, but for books.
- [Audiobookshelf](https://www.audiobookshelf.org/) is a self-hosted audiobook and podcast server.
- [Prowlarr](https://wiki.servarr.com/prowlarr) can keep track of indexers, which are services that
  keep track of Torrent or UseNet links. One can search an indexer for certain content and find a
  where to download this. **Note**: when adding an indexer, please do not set the "seed ratio" to
  less than 1. Less than 1 means that you upload less than you download. Not only is this
  unfriendly towards your fellow users, but it can also get you banned from certain indexers.
- [qBittorrent](https://www.qbittorrent.org/) can download torrents and provides a bunch more
  features for management.
- [Tracearr](https://tracearr.com/) monitors Plex activity and provides viewing analytics. See the
  [official installation guide](https://docs.tracearr.com/getting-started/installation).
- [Seerr](https://seerr.dev/) is a show and movie request management and media discovery
  tool (successor to Overseerr).

## Setup

1. To get started, clone the repository in a directory of your choosing. **Note: this will be where
   your installation and media will be as well, so think about this a bit.**
2. Copy `.env.sample` to a real `.env` by running `$ cp .env.sample .env`.
3. Set the environment variables to your liking.
4. Before the first startup, generate four distinct secrets and save each output under
   its corresponding key in `.env`:

   ```bash
   openssl rand -hex 16 # GLUETUN_API_KEY
   openssl rand -hex 32 # TRACEARR_DB_PASSWORD
   openssl rand -hex 32 # TRACEARR_JWT_SECRET
   openssl rand -hex 32 # TRACEARR_COOKIE_SECRET
   ```

   `TRACEARR_PORT` defaults to `3000`. Keep the secrets with your backups. The database password is used at
   initialization, so changing it in `.env` alone does not change an existing database password.

5. **Linux hosts only:** run `./setup.sh` as superuser. This creates the service users and the
   `mediacenter` group, prepares the `/config`, `/data` and `/transcode_cache` directories, and
   sets permissions. On Docker Desktop (macOS/Windows) bind mounts are auto-created inside the
   Docker VM, so this step is not needed.
6. Deploy the stack with [Alchemy](https://alchemy.run):

   ```bash
   pnpm install
   pnpm alchemy deploy
   ```

   The deployment is a TypeScript program, split into modules that mirror the old Compose stacks:
   - `alchemy.run.ts` - Stack root: providers, shared network, stack toggles
   - `src/config.ts` - every `.env` key, typed, with defaults
   - `src/stacks/vpn-torrent.ts` - VPN and torrent services (gluetun, qbittorrent, watchdog)
   - `src/stacks/arr.ts` - *arr services (sonarr, radarr, prowlarr, ersatztv + tailscale sidecars,
     audiobookshelf + sidecar, optional readarr pair)
   - `src/stacks/media-tools.ts` - Media management tools (seerr, bazarr, recyclarr)
   - `src/stacks/transcoding.ts` - Transcoding services (tdarr, tdarr-node)
   - `src/stacks/monitoring.ts` - Plex monitoring (tracearr, tracearr-db, tracearr-redis)

   If you want to enable the optional readarr pair, set `ENABLE_READARR=true` in `.env`; disable a
   whole stack with its `ENABLE_*` flag (for example `ENABLE_TRANSCODING=false`). Preview any
   change first with `pnpm alchemy plan`.

7. Back up `.env` and the `.alchemy/` directory (Alchemy's state store, created by the first
   deploy). Losing `.alchemy/` does not lose data — the containers keep running — but Alchemy
   forgets what it owns and you would have to re-adopt resources.

That's it! Your containers are now up and you can continue to set up the settings in them. Please
take a look at [important notes](#important-notes) before you continue.

Day-2 operations are unchanged from the Compose days: container names are identical, so
`docker logs -f sonarr`, `docker exec recyclarr recyclarr sync` and `docker restart gluetun`
all keep working. Alchemy also offers `pnpm alchemy logs` and `pnpm alchemy plan`.

The Compose→Alchemy port is pinned by a contract test suite (`pnpm test`, `test/contract.spec.ts`):
an expectations table for all 19 services — image, ports, mounts, env, network-namespace donors,
user, labels — asserted against the *running* containers, not the code. CI runs it against every
ephemeral deploy; locally it takes about a second against the live stack. Change a service's
contract by editing the table first, then the stack.

Remote access to the host itself (SSH over the tailnet, Rex sessions from any device, the
manual-trigger deploy workflow) is documented in [docs/remote-access.md](docs/remote-access.md).

## Update containers

To update your containers to the latest images:

> If you want to import Tautulli history, complete and verify that import before updating below.

1. Pull latest images and restart the containers whose image changed, in one command:

   ```bash
   PULL_IMAGES=true pnpm alchemy deploy
   ```

   Plain `pnpm alchemy deploy` never pulls: deploys reuse exactly the image versions the engine
   already has, so updates are always deliberate (the frozen-versions rule from
   [ADR-009](docs/adr/ADR-009-adopt-alchemy-as-deployment-tool.md)).

2. Optionally, remove obsolete images:

```bash
docker image prune
```

## Get IP Address

To get your server's IP address:

```bash
ifconfig | grep "inet " | grep -v 127.0.0.1
```

## Services Documentation

This stack includes the following services:

### Active Services

- **gluetun** (VPN)
  - Port: 8080 (for qBittorrent WebUI)
  - VPN service provider wrapper that routes traffic through a VPN. Used by qBittorrent.
  - Handles port forwarding automatically via `VPN_PORT_FORWARDING_UP_COMMAND`.

- **qbittorrent** (Torrent Client)
  - Port: 8080 (via gluetun; container-internal port is 8080)
  - BitTorrent client with web UI. Downloads torrents found by the *arr services.
  - **Note**: Enable "Bypass authentication for clients on localhost" in WebUI settings for port forwarding to work.
  - Completed downloads keep seeding under their original filenames while the library gets renamed
    hardlinks — see [ADR-003](docs/adr/ADR-003-hardlink-imports-for-seeding.md).

- **sonarr** (TV Shows)
  - Port: 8989
  - Manages TV show collection, monitors for new episodes, and organizes downloads.

- **radarr** (Movies)
  - Port: 7878
  - Manages movie collection, monitors for releases, and organizes downloads.

- **prowlarr** (Indexer Manager)
  - Port: 9696
  - Manages indexers (torrent/usenet trackers) and syncs them with Sonarr, Radarr, and other *arr services.

- **tracearr** (Plex Monitoring)
  - Port: 3000 by default (`TRACEARR_PORT`); open `http://<server-ip>:3000`.
  - Persistent data is stored in the named volumes `ezarr_tracearr_backups`, `ezarr_tracearr_db`
    and `ezarr_tracearr_redis` (adopted from the old Compose project by the Alchemy stack, and
    retained so `alchemy destroy` can never delete them — volume names cannot be renamed
    without moving data, so they keep the project's old name). The database and Redis run as
    `estebarr-tracearr-db` and `estebarr-tracearr-redis`, private services with no host ports.

- **seerr** (Media Requests)
  - Port: 5055
  - Media request management and discovery tool. Allows users to request movies and TV shows.
  - Migrated from Overseerr to Seerr (unified project supporting Jellyfin, Plex, and Emby).

- **bazarr** (Subtitles)
  - Port: 6767
  - Manages and downloads subtitles for movies and TV shows in your collection.

- **tdarr** (Media Transcoding)
  - Ports: 8265 (webUI), 8266 (server), 8267 (internal node)
  - Distributed transcoding system for optimizing media files. Includes server and node components.

- **tdarr-node** (Transcoding Node)
  - No exposed ports (uses tdarr network)
  - Worker node for tdarr that performs the actual transcoding tasks.

- **recyclarr** (Quality Profile Sync)
  - No exposed ports (CLI tool, no web UI)
  - Automatically synchronizes recommended settings from TRaSH guides to Sonarr and Radarr instances.
  - See [Recyclarr Setup Guide](docs/recyclarr.md) for detailed setup instructions.

- **audiobookshelf** (Audiobook Server)
  - Port: 13378 (published via the tailscale-audiobookshelf sidecar, since it shares that container's network namespace)
  - Self-hosted audiobook and podcast server.
  - Also reachable on your tailnet at `http://audiobookshelf` (MagicDNS) or the container's Tailscale IP.

- **tailscale-audiobookshelf** (Tailscale VPN sidecar for audiobookshelf)
  - Port: 13378 (forwards to audiobookshelf's web UI on the LAN)
  - Runs Tailscale in-kernel (needs `/dev/net/tun` and `net_admin`, like gluetun).
  - Authenticate with a reusable, pre-authorized auth key from
    [Tailscale admin keys](https://login.tailscale.com/admin/settings/keys) set as
    `TS_AUTHKEY_AUDIOBOOKSHELF` in `.env`, or leave it empty and open the login URL printed in
    `docker logs tailscale-audiobookshelf`. Login state persists in
    `/config/tailscale-audiobookshelf-config`, so you only authenticate once.

- **ersatztv** (Live TV/DVR)
  - Port: 8409 (published via the tailscale-ersatztv sidecar, since it shares that container's network namespace)
  - Streams channels to Plex; see
    [ADR-002](docs/adr/ADR-002-route-ersatztv-through-tailscale.md) for why Plex should
    reach it at `http://ersatztv:8409` on the tailnet instead of `localhost:8409`.
  - Image: `ersatztv/legacy` — the maintained namespace (the old `jasongdove/*` tags are
    frozen at v26.3.0). See [ADR-004](docs/adr/ADR-004-upgrade-ersatztv-image.md) and the
    [performance research](docs/research/ersatztv-performance.md).
  - Transcoding is software-only on this host (ErsatzTV in Docker on macOS has no
    hardware acceleration path); transcode scratch lives in a tmpfs at `/transcode`.
  - **Live TV artwork workaround (PMS 1.43.5+)**: the server's SSRF guard refuses to
    proxy XMLTV image URLs that resolve to private/tailnet addresses, so guide + artwork
    are served through the public Tailscale Funnel
    (`https://ersatztv.tail27222.ts.net`) with the funnel ingress IPs pinned in
    `/etc/hosts` on the Mac, and the Plex guide source pointed at the funnel URL.
    Full design, rollback, and the black-tile triage/remediation runbook (missing
    posters are usually a source-library gap, not this bug — fix by adding the show
    to Sonarr) live in
    [ADR-007](docs/adr/ADR-007-workaround-plex-ssrf-guard-via-funnel.md) and the
    `plex-livetv-artwork` project skill (`.opencode/skill/plex-livetv-artwork/`).

- **tailscale-ersatztv** (Tailscale VPN sidecar for ersatztv)
  - Port: 8409 (forwards to ersatztv's web UI on the LAN)
  - Same pattern and auth flow as tailscale-audiobookshelf, with
    `TS_AUTHKEY_ERZATV` in `.env` (note the spelling, matching the existing `.env`).

### Commented Out Services

The following services are available but disabled by default:

- **readarr-ebooks** (Books - Ebooks instance)
- **readarr-audiobooks** (Books - Audiobooks instance)

To enable them, set `ENABLE_READARR=true` in `.env` and run `pnpm alchemy deploy`.

## Tracearr and Tautulli migration

Tracearr uses the recommended three-container deployment (Tracearr, TimescaleDB, and Redis).
Allow at least 1 GB of memory; 2 GB is recommended. See the [Tracearr installation
guide](https://docs.tracearr.com/getting-started/installation) for application configuration.

Tautulli is no longer an active service in this repository. An already deployed orphan Tautulli
container can optionally be used to import history. First sync or add the Plex server in Tracearr,
then go to **Settings > Import**, provide the Tautulli URL and API key, and select the target Plex
server. The [official import guide](https://docs.tracearr.com/getting-started/import) uses Tautulli's
live API; it does not convert a database automatically. Keep Tautulli reachable until the import is
verified, then back it up before retiring its container. Only after that may the documented update
command remove the orphan. This change does not delete `/config/tautulli-config` or its existing OS
user.

## Important notes

- When linking one service to another, remember to use the container name instead of `localhost`.
- Please set the settings of the *arr containers as soon as possible to the following (use
  advanced):
  - Media management:
    - Use hardlinks instead of Copy: `true`
    - Root folder: `/data/media/` and then tv, movies or music depending on service
  - Make sure to set a username and password for all servarr services and qBittorrent!
- In qBittorrent, after connecting it to the *arr services, you can indicate it should move
  torrents in certain categories to certain directories, like torrents in the `radarr` category
  to `/data/torrents/movies`. You should do this. Also set the `Default Save Path` to
  `/data/torrents`. Set "Run external program on torrent completion" to true and enter this in the
  field: `chmod -R 775 "%F/"`.
- Seeding and the library don't fight each other, thanks to hardlinks (see
  [ADR-003](docs/adr/ADR-003-hardlink-imports-for-seeding.md)). When Sonarr/Radarr import a
  finished torrent, they don't copy or move it: they create a second name for the same data,
  renamed into `/data/media/tv/<Show>/Season XX/`. The torrent keeps seeding its original
  filename in `/data/torrents/...`, disk usage stays at one copy, and the whole flow is automatic
  (the show just has to exist in Sonarr/Radarr). When you're done seeding, removing a torrent
  **and its data** from qBittorrent is always safe — the media library copy is untouched and keeps
  playing. Two rules: never split torrents and media into separate bind mounts (that silently
  turns imports into space-doubling copies), and don't edit files in place (any change affects
  both names).
- You'll have to add indexers in Prowlarr by hand. Use Prowlarrs settings to connect it to the
  other *arr apps.
