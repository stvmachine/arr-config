# My Plex container

[![Check running](https://github.com/Luctia/ezarr/actions/workflows/check_running.yml/badge.svg)](https://github.com/Luctia/ezarr/actions/workflows/check_running.yml)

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
- [Tautulli](https://tautulli.com/) is a monitoring application for PleX  which can keep track of
  what has been watched, who watched it, when and where they watched it, and how it was watched.
- [Seerr](https://seerr.dev/) is a show and movie request management and media discovery
   tool (successor to Overseerr).

## Setup

1. To get started, clone the repository in a directory of your choosing. **Note: this will be where
   your installation and media will be as well, so think about this a bit.**
2. Copy `.env.sample` to a real `.env` by running `$ cp .env.sample .env`.
3. Set the environment variables to your liking. Note that `ROOT_DIR` should be the directory you
   have cloned this in.
4. Run `setup.sh` as superuser. This will set up your users, a system of directories, ensure
   permissions are set correctly and sets some more environment variables for docker compose.
5. The Docker Compose configuration is split into modular files organized by stack:
   - `docker-compose.yml` - Main file that includes all stack configurations
   - `stacks/vpn-torrent/compose.yml` - VPN and torrent services (gluetun, qbittorrent, qbittorrent-natmap)
   - `stacks/arr/compose.yml` - *arr services (sonarr, radarr, prowlarr, and optional services)
   - `stacks/media-tools/compose.yml` - Media management tools (seerr, bazarr, recyclarr)
   - `stacks/transcoding/compose.yml` - Transcoding services (tdarr, tdarr-node)

   If you want to disable a service, comment it out in the appropriate stack file, or comment out the entire stack include in `docker-compose.yml`.
6. Run `docker compose up`.

That's it! Your containers are now up and you can continue to set up the settings in them. Please
take a look at [important notes](#important-notes) before you continue.

## Update Docker Compose Containers

To update your containers to the latest images:

1. Pull latest images:

   ```bash
   docker compose pull
   ```

2. Then restart containers:

   ```bash
   docker compose up -d --remove-orphans
   ```

3. Optionally, remove obsolete images:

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
  - Port: 8080 (for qBittorrent)
  - VPN service provider wrapper that routes traffic through a VPN. Used by qBittorrent and qbittorrent-natmap.

- **qbittorrent** (Torrent Client)
  - Port: 8080 (via gluetun)
  - BitTorrent client with web UI. Downloads torrents found by the *arr services.

- **qbittorrent-natmap** (NAT Mapping)
  - No exposed ports (uses gluetun network)
  - Automatically maps NAT ports for qBittorrent to improve connectivity.

- **sonarr** (TV Shows)
  - Port: 8989
  - Manages TV show collection, monitors for new episodes, and organizes downloads.

- **radarr** (Movies)
  - Port: 7878
  - Manages movie collection, monitors for releases, and organizes downloads.

- **prowlarr** (Indexer Manager)
  - Port: 9696
  - Manages indexers (torrent/usenet trackers) and syncs them with Sonarr, Radarr, and other *arr services.

- **tautulli** (Plex Monitoring)
  - Port: 8181
  - Monitors Plex media server activity, tracks what's being watched, and provides analytics.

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

### Commented Out Services

The following services are available but are commented out by default in `stacks/arr/compose.yml`:

- **readarr-ebooks** (Books - Ebooks instance)
- **readarr-audiobooks** (Books - Audiobooks instance)
- **ersatztv** (Live TV/DVR)
- **audiobookshelf** (Audiobook Server)

To enable any of these services, uncomment their configuration in `stacks/arr/compose.yml`.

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
- You'll have to add indexers in Prowlarr by hand. Use Prowlarrs settings to connect it to the
  other *arr apps.
