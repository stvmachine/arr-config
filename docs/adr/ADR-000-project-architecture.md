# ADR-000: Project Architecture - Ezarr Media Stack

## Status

Accepted

## Context

This project is a Docker Compose-based media stack designed for self-hosted media management. It provides a complete solution for managing, downloading, and organizing media content including TV shows, movies, and related metadata.

The architecture follows these principles:
- **Modularity**: Services are organized into logical stacks that can be independently managed
- **Security**: VPN tunneling for torrent traffic, isolated service networks
- **Maintainability**: Environment-based configuration, automated setup scripts
- **Scalability**: Support for distributed transcoding and multiple *arr services

## Decision

Adopt a modular Docker Compose architecture with the following structure:

### Stack Organization

Services are grouped into four main stacks:

1. **VPN-Torrent Stack** (`stacks/vpn-torrent/compose.yml`)
   - VPN tunnel (gluetun) for secure torrent traffic
   - qBittorrent torrent client
   - NAT mapping service for improved connectivity

2. **Arr Stack** (`stacks/arr/compose.yml`)
   - Sonarr (TV show management)
   - Radarr (movie management)
   - Prowlarr (indexer management)
   - Optional: Readarr, Audiobookshelf, ErsatzTV

3. **Media Tools Stack** (`stacks/media-tools/compose.yml`)
   - Seerr (media request management)
   - Bazarr (subtitle management)
   - Recyclarr (quality profile synchronization)

4. **Transcoding Stack** (`stacks/transcoding/compose.yml`)
   - Tdarr server and node for distributed media transcoding

### Key Architectural Decisions

#### 1. Modular Compose Files
- Each stack is defined in its own `compose.yml` file
- Main `docker-compose.yml` includes all stacks via `include` directive
- Allows selective enablement/disablement of services

#### 2. Centralized Configuration
- Environment variables in `.env` file
- Shared group ID (`PGID=13000`) for all media services
- Individual user IDs (`PUID_*`) for service isolation
- Timezone and VPN configuration centralized

#### 3. Directory Structure
```
/config/          # Service configuration directories
/data/            # Media and torrent storage
  /torrents/      # Active torrent downloads
  /media/         # Organized media library
/transcode_cache/ # Temporary transcoding files
```

#### 4. User/Group Management
- Dedicated `mediacenter` group (GID 13000)
- Individual service users with specific UIDs
- Consistent permission model across all services
- Setup script (`setup.sh`) automates user/group creation

#### 5. Network Architecture
- Default Docker bridge network for service communication
- VPN network isolation for torrent traffic
- Container name-based DNS resolution for inter-service communication

## Consequences

### Positive
- **Modularity**: Easy to add/remove services without affecting others
- **Consistency**: Standardized configuration and permission model
- **Security**: VPN isolation for sensitive traffic
- **Maintainability**: Clear separation of concerns
- **Scalability**: Easy to add transcoding nodes or additional *arr services

### Negative
- **Complexity**: Multiple compose files require understanding of include mechanism
- **Resource Usage**: Multiple containers consume more resources than monolithic approach
- **Learning Curve**: Users must understand Docker Compose and service relationships

## Related Decisions

- [ADR-001: Migration from Overseerr to Seerr](ADR-001-migrate-overseerr-to-seerr.md)

## References

- [Docker Compose Documentation](https://docs.docker.com/compose/)
- [Servarr Wiki](https://wiki.servarr.com/)
- [Project README](../README.md)
