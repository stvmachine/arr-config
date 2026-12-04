# ADR-002: Route ErsatzTV through Tailscale

## Status

Accepted (ErsatzTV part). The Tailscale proxy for native Plex was attempted
alongside this change, did not work in this environment, and was removed;
Plex keeps running natively with its existing remote access for now.

## Context

Plex Media Server runs **natively on the host** (pruned from Docker in commit
ae18fe6, "refactor: pruned plex container"). The other services — including
ErsatzTV — run as containers under Docker Desktop on macOS. Two paths in this
setup have proven unstable:

1. **Plex → ErsatzTV via `http://localhost:8409`** fails intermittently and is
   unstable for long-lived streaming connections. On Docker Desktop for macOS,
   published ports are proxied through Docker Desktop's userland network layer
   (vpnkit/gvisor), not a real host bridge — an extra translation hop that does
   not handle sustained HLS traffic well.
2. **Plex from outside the network** is unreliable. Remote access depends on NAT
   port forwarding (frequently broken or re-negotiated behind home routers) or
   on the plex.tv relay service, and degrades when both fail.

Meanwhile, the `tailscale-audiobookshelf` sidecar (commit 934e066) established a
working precedent: per-service Tailscale nodes give every service a stable
WireGuard path and a MagicDNS name, independent of published ports.

## Decision

1. **ErsatzTV** is enabled as a container that shares the network namespace of
   a `tailscale-ersatztv` sidecar (the audiobookshelf pattern). The sidecar
   publishes port 8409 for unchanged LAN access and joins the tailnet as
   `ersatztv`. Plex should be reconfigured to reach ErsatzTV at
   `http://ersatztv:8409` over the tailnet instead of `localhost:8409`, which
   removes the Docker Desktop port proxy from the streaming path entirely.
2. **Plex (native)** stays as-is. A `tailscale-plex` proxy container (Tailscale
   node `plex`, `TS_DEST_IP` 1:1 NAT to the host) was implemented and brought
   up, but tailnet clients could not reach Plex through it (details below), so
   it was removed rather than shipped half-working.

## Alternatives Considered (ErsatzTV)

- **Keep publishing the port and have Plex use `localhost:8409`**: the status
  quo — the unstable path this ADR exists to remove.
- **Plex uses the host's LAN IP instead of `localhost`**: same Docker Desktop
  proxy hop, same instability.
- **Tailscale subnet router instead of per-service nodes**: advertises the whole
  LAN into the tailnet; rejected as broader exposure than needed and it still
  routes remote clients through the same Docker Desktop networking.

## The `tailscale-plex` attempt, and why it was removed

The proxy design was sound on paper: a Tailscale node with hostname `plex`
running in kernel mode with `TS_DEST_IP=192.168.65.254` (the IPv4 that
`host.docker.internal` resolves to inside Docker Desktop), which 1:1 NATs all
incoming tailnet traffic to the native Plex on the host — leaving LAN behaviour
untouched. Observed results:

- The node joined the tailnet successfully and installed its proxy rules
  (`iptables` PREROUTING DNAT + mark-based MASQUERADE).
- Direct container → host connectivity worked (`wget http://192.168.65.254:32400/identity`
  returned Plex XML), and `tailscale ping` between the proxy node and other
  tailnet nodes succeeded via a direct path.
- **TCP connections through the proxy never completed**: `wget` from other
  tailnet nodes to `http://<plex-node-ip>:32400/identity` timed out, while every
  rule in the proxy's `ts-forward` chain showed zero packet counters — the SYN
  never traversed the container's forwarding path at all.
- Two independent dead-ends were identified before the investigation was
  stopped:
  1. Tailscale's own anti-spoof rule
     (`ts-forward -s 100.64.0.0/10 -o tailscale0 -j DROP`) matches the
     SYN-ACK: after conntrack reverses the DNAT, the reply's source is the
     proxy node's own tailnet IP, which lies inside 100.64.0.0/10.
  2. Cross-node data flows between containerized Tailscale nodes inside the
     same Docker Desktop VM also failed outside this setup
     (ersatztv → audiobookshelf timed out the same way), so the failure is not
     specific to the DNAT proxy.
- The user opted to remove the proxy rather than keep debugging it.

Possible future directions if Plex tailnet access is revisited:

- Retry after a Tailscale image update (the netfilter/proxy code path may be
  fixed upstream; the running image was 1.104.7).
- `TS_SERVE_CONFIG` reverse proxy (userspace mode, no netfilter at all).
- Running Tailscale natively on the host (Tailscale.app) — this also solves the
  Plex → ErsatzTV name resolution requirement below, and exposes native Plex
  on the tailnet under the host's node name without any proxy container.

## Consequences

### Positive

- Plex → ErsatzTV can stream over a direct tailnet connection; the Docker
  Desktop published-port proxy (the unstable hop) is out of the path.
- Consistent with the audiobookshelf precedent: one auth key and one state
  volume, MagicDNS name for the service.
- LAN access is preserved: ErsatzTV via the sidecar's published 8409.

### Negative

- One more Tailscale node (and container) to maintain.
- Plex reaching ErsatzTV **by name** requires the host's Tailscale.app to be
  connected and MagicDNS enabled on the tailnet. The host's Tailscale is
  currently stopped; it must be running for `http://ersatztv:8409` to resolve.
- Plex remains reachable from outside the network only via its existing
  remote-access mechanisms (NAT port forwarding / plex.tv relay); the
  instability reported there is not yet addressed.

## Migration Details

### Changes Made

- **Enabled**: `ersatztv` container, now using
  `network_mode: "service:tailscale-ersatztv"` (previously commented out with a
  published port).
- **Added**: `tailscale-ersatztv` sidecar in `stacks/arr/compose.yml`
  (publishes 8409 for LAN; tailnet name `ersatztv`).
- **Added**: `TS_AUTHKEY_ERZATV` in `.env.sample` (spelling matches the
  existing `.env`).

### Files Modified

- `stacks/arr/compose.yml`
- `.env.sample`
- `README.md`
- `CHANGELOG.md`

### Operational Steps

1. Ensure the host's Tailscale.app is connected (required for Plex to resolve
   `ersatztv` by MagicDNS).
2. `docker compose up -d tailscale-ersatztv ersatztv`
   (or a full `docker compose up -d --remove-orphans`).
3. In Plex, point the ErsatzTV tuner/plugin at `http://ersatztv:8409`
   instead of `http://localhost:8409`.

## References

- [Tailscale Docker configuration parameters](https://tailscale.com/docs/features/containers/docker/docker-params)
- [tailscale containerboot settings](https://github.com/tailscale/tailscale/blob/main/cmd/containerboot/settings.go)
- Commit 934e066 "feat(arr): route audiobookshelf through tailscale"
- Commit ae18fe6 "refactor: pruned plex container"
