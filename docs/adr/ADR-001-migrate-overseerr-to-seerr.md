# ADR-001: Migration from Overseerr to Seerr

## Status

Accepted

## Context

Overseerr (https://github.com/sct/overseerr) has been archived and is no longer receiving new features or major updates. The project has been superseded by Seerr (https://github.com/seerr-team/seerr), a unified project that merges Overseerr and Jellyseerr functionality.

Key factors driving this decision:
- Overseerr repository was archived on February 15, 2026
- Seerr provides continued support and development
- Seerr supports multiple media servers (Jellyfin, Plex, Emby) in a single codebase
- Automatic migration path exists from Overseerr to Seerr
- Seerr is actively maintained with regular releases (current version: 3.2.0)

## Decision

Migrate from Overseerr to Seerr by:
1. Updating Docker Compose configuration to use Seerr image
2. Preserving existing configuration and data through automatic migration
3. Updating documentation and scripts to reflect the new service name

## Consequences

### Positive
- Continued access to security updates and new features
- Unified codebase supporting multiple media server types
- Active community support and development
- Automatic migration preserves all existing data (users, requests, settings)
- No manual database migration required

### Negative
- Service name change from "overseerr" to "seerr" requires updates to:
  - Docker Compose files
  - Setup scripts
  - Documentation
  - Environment variables
- Container now requires `init: true` configuration
- Container runs as `node` user (UID 1000) instead of root, requiring permission adjustments
- Users need to update bookmarks and references from port 5055 (same port, different service name)

## Migration Details

### Changes Made
- **Docker Image**: `sctx/overseerr:latest` → `ghcr.io/seerr-team/seerr:latest`
- **Container Name**: `overseerr` → `seerr`
- **Config Path**: `/config/overseerr-config` → `/config/seerr-config`
- **Environment Variable**: `PUID_OVERSEERR` → `PUID_SEERR`
- **Added**: `init: true` to Docker Compose service configuration

### Files Modified
- `stacks/media-tools/compose.yml`
- `setup.sh`
- `README.md`
- `.env`
- `.env.sample`

### Migration Steps Executed
1. Backup existing Overseerr configuration
2. Copy configuration to new Seerr location
3. Pull new Seerr Docker image
4. Start Seerr container
5. Verify automatic migration completes successfully

## References

- [Seerr GitHub Repository](https://github.com/seerr-team/seerr)
- [Seerr Migration Guide](https://docs.seerr.dev/migration-guide)
- [Overseerr Archive Notice](https://github.com/sct/overseerr)
- [Seerr Release Announcement](https://docs.seerr.dev/blog/seerr-release)
