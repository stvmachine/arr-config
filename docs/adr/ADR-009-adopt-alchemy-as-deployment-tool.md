# ADR-009: Adopt Alchemy as the Deployment Tool

## Status

Accepted

## Context

Since ADR-000 the stack has been deployed with Docker Compose: a root
`docker-compose.yml` including five `stacks/*/compose.yml` files, an `.env`
file for interpolation, `setup.sh` for Linux host preparation, and a GitHub
workflow that smoke-deploys the whole project on an ephemeral runner.

This worked, but with costs that grew over time:

- **No state.** Compose reconciles from nothing each run; it cannot report
  drift, plan a change, or tell you what it would do before doing it.
- **Update flow is multi-step and forgettable** (`docker compose pull`, then
  `docker compose up -d --remove-orphans`, then `docker image prune`), and any
  `up -d` silently picks up whatever `latest` images happen to be local —
  upgrades and config changes were indistinguishable.
- **Secrets leaked into git.** The watchdog's `GLUETUN_API_KEY`,
  `QBT_USER`/`QBT_PASS` were hardcoded in `stacks/vpn-torrent/compose.yml`.
- **Comment-based toggling.** Disabling a service meant editing YAML comments.

[Alchemy](https://alchemy.run) (v2, Effect-based) provides a typed
TypeScript deployment program with a real state store, `plan` (dry-run),
drift detection, adoption of pre-existing Docker resources, bounded health
gates, and `Config.Redacted` secrets — with a first-class
`@alchemy.run/docker` provider that covers every feature this stack uses
(`network_mode: service:` via `networkMode: { container }`, bind mounts,
named volumes, capAdd, sysctls, ulimits, tmpfs, healthchecks, restart
policies, init, entrypoint/command overrides).

## Decision

Replace Docker Compose with an Alchemy stack:

- **Structure** — `alchemy.run.ts` (Stack root) + `src/config.ts` (typed
  reads of every `.env` key) + `src/lib/docker.ts` (shared helpers) +
  `src/stacks/{vpn-torrent,arr,media-tools,transcoding,monitoring}.ts`,
  mirroring the old Compose stack split one-to-one.
- **Names are load-bearing.** Every container keeps its Compose name
  (`sonarr`, `gluetun`, `ezarr-tracearr-db`, …) and the networks keep theirs
  (`ezarr_default`, `ezarr_tracearr-network`), so `docker exec`/`logs`/`restart`
  habits, DNS aliases, and internal URLs keep working unchanged.
- **Data never moves.** All persistent state lives in `/config` + `/data`
  bind mounts and the three named volumes `ezarr_tracearr_{db,backups,redis}`,
  which the stack declares with those physical names, `adopt(true)`, and
  `RemovalPolicy.retain()` — even `alchemy destroy` cannot delete them.
- **Frozen deploys, opt-in updates.** Images are declared through
  `Docker.RemoteImage` with `alwaysPull: PULL_IMAGES` (default `false`):
  deploys reuse exactly the engine's current image versions; update day is
  `PULL_IMAGES=true pnpm alchemy deploy`.
- **Health gates are Actions.** Compose's `depends_on:
  { condition: service_healthy }` (qbittorrent after gluetun; tracearr after
  its database and Redis) is reproduced by a `WaitForHealthy` `Alchemy.Action`
  that polls during apply and passes a token downstream resources consume,
  ordering them after the gate. `WAIT_FOR_HEALTHY=false` disables the gates
  (used by CI, where placeholder VPN credentials never turn healthy).
- **Toggles over comments.** `ENABLE_VPN_TORRENT`, `ENABLE_ARR`,
  `ENABLE_MEDIA_TOOLS`, `ENABLE_TRANSCODING`, `ENABLE_MONITORING` (default
  `true`) and `ENABLE_READARR` (default `false`, replacing the commented-out
  readarr pair).
- **Secrets out of git.** `GLUETUN_API_KEY` and the qBittorrent credentials
  move from the Compose file into `.env` (same values, so running behavior is
  unchanged), read via `Config.Redacted`.
- **CI parity.** `check_running.yml` typechecks and deploys the full stack to
  the ephemeral runner engine, then asserts all 19 containers exist and the
  sixteen non-VPN ones run.
- `setup.sh` stays for Linux hosts (users, groups, directories, permissions);
  on Docker Desktop bind mounts are auto-created in the VM and it is not
  needed.

This supersedes the Compose-specific parts of
[ADR-000](ADR-000-project-architecture.md) (modular compose files, include
mechanism). ADR-002/004/008 record past decisions; their `docker compose`
commands are historical.

## Cutover runbook (zero data movement)

1. **Pre-flight backup** (old stack still running):
   `docker exec ezarr-tracearr-db-1 pg_dump -U tracearr -d tracearr -Fc > ~/tracearr-pre-cutover.dump`
2. Ensure `.env` has `GLUETUN_API_KEY` set (it was already required by the old
   Compose gluetun environment; the watchdog previously hardcoded the same
   value in git).
3. `pnpm install && pnpm alchemy plan` — expect every container `create`,
   the three volumes `adopted`, images `adopted` (no pulls).
4. **Maintenance window**: `docker compose down` — removes containers and
   networks only; named volumes and bind mounts are untouched.
5. `pnpm alchemy deploy` — creates all containers with identical names,
   mounting the same bind mounts and the same adopted volumes. The first
   deploy waits for gluetun, the tracearr database, and Redis to report
   healthy before starting their dependants.
6. **Verify**: tracearr UI history intact; *arr WebUIs; qBittorrent reachable
   through `http://<server-ip>:8080` and the watchdog syncing the forwarded
   port (`docker logs gluetun-qbt-watchdog`); ersatztv/audiobookshelf on LAN
   ports and the tailnet; tdarr node connected.
7. Retire the old Compose files (remove from the tree; git history keeps
   them). Rollback until then: `git revert` the conversion and
   `docker compose up -d` — data never moved, so rollback is non-destructive.

## Consequences

### Positive

- One-command, deliberate updates with `PULL_IMAGES=true pnpm alchemy deploy`.
- `pnpm alchemy plan` previews every change; drift is detectable
  (`alchemy drift`).
- Secrets are no longer committed; redacted values stay off CLI arguments.
- Stack/service toggles are explicit flags instead of YAML comment edits.
- The `.alchemy/` state store gives the stack a memory of what it owns.

### Negative

- Node.js 24 + pnpm become deployment prerequisites (already present on the
  maintainer's machines and CI runners).
- `.alchemy/` is one more thing to back up (losing it forces re-adoption,
  not data loss).
- Explicit container names mean no side-by-side stage isolation on a single
  engine — acceptable for a single-host homelab; CI uses an ephemeral engine.
- The health gates and update policy are behavior Alchemy gives us as
  primitives, but they are our code now (`src/lib/docker.ts`) rather than
  Compose features.

## Related Decisions

- Supersedes (in part): [ADR-000](ADR-000-project-architecture.md)
- Unchanged: [ADR-002](ADR-002-route-ersatztv-through-tailscale.md),
  [ADR-003](ADR-003-hardlink-imports-for-seeding.md),
  [ADR-004](ADR-004-upgrade-ersatztv-image.md),
  [ADR-008](ADR-008-restore-plex-tuner-hdtc-shim.md)

## References

- [Alchemy](https://alchemy.run) — docs and concepts
- [Docker provider](https://alchemy.run/docker) — containers, networks,
  volumes, adoption, removal policies
