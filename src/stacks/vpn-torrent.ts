import * as Docker from "@alchemy.run/docker";
import type { Input } from "alchemy";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import type { StackConfig } from "../config.ts";
import { image, lsioEnv, WaitForHealthy } from "../lib/docker.ts";

export interface VpnTorrentDeps {
  config: StackConfig;
  /** Shared bridge network name (the Compose project's `ezarr_default`). */
  network: Input<string>;
}

/**
 * VPN and torrent stack: gluetun (WireGuard tunnel + port forwarding),
 * qbittorrent (shares gluetun's network namespace so all torrent traffic
 * goes through the tunnel), and the gluetun-qbt-watchdog that keeps
 * forwarded ports and qBittorrent in sync.
 */
export const deployVpnTorrent = ({ config, network }: VpnTorrentDeps) =>
  Effect.gen(function* () {
    // https://github.com/qdm12/gluetun-wiki/tree/main/setup#setup
    const gluetun = yield* Docker.Container("gluetun", {
      name: "gluetun",
      image: yield* image(config, "gluetun-image", "ghcr.io/qdm12/gluetun", "v3"),
      restart: "unless-stopped",
      labels: {
        "estebarr.managed": "true",
        // One-time marker: gluetun was recreated to move it onto
        // estebarr_default — a running gluetun netns refuses Docker's
        // in-place gateway update ("network is unreachable").
        "estebarr.network-migration": "2027-01-01",
      },
      capAdd: ["NET_ADMIN"],
      networks: [{ name: network, aliases: ["gluetun"] }],
      ports: [{ external: 8080, internal: 8080 }],
      volumes: [
        { hostPath: "/config/gluetun-config", containerPath: "/gluetun" },
        { hostPath: "/config/tmp/gluetun", containerPath: "/tmp/gluetun" },
        {
          hostPath: "/var/run/docker.sock",
          containerPath: "/var/run/docker.sock",
          readOnly: true,
        },
      ],
      environment: {
        UPDATER_PERIOD: "24h",
        VPN_SERVICE_PROVIDER: "custom",
        VPN_TYPE: "wireguard",
        VPN_PORT_FORWARDING: "on",
        VPN_PORT_FORWARDING_PROVIDER: "protonvpn",
        VPN_ENDPOINT_IP: config.vpn.endpointIp,
        VPN_ENDPOINT_PORT: String(config.vpn.endpointPort),
        WIREGUARD_PUBLIC_KEY: config.vpn.wireguardPublicKey,
        WIREGUARD_PRIVATE_KEY: config.vpn.wireguardPrivateKey,
        WIREGUARD_ADDRESSES: config.vpn.wireguardAddresses,
        TZ: config.timezone,
        PUID: String(config.puid.gluetun),
        PGID: String(config.pgid),
        HTTP_CONTROL_SERVER_AUTH_DEFAULT_ROLE: JSON.stringify({
          auth: "apikey",
          apikey: Redacted.value(config.gluetunApiKey),
        }),
      },
      start: true,
    });

    // Compose gated qbittorrent on `gluetun: service_healthy`. The gate is an
    // apply-time Action between gluetun and qbittorrent: it polls gluetun's
    // healthcheck and passes the container id through, and qbittorrent
    // consumes it as its network-namespace donor — so qbittorrent only
    // starts once the tunnel is up. gluetun's own firewall blocks traffic
    // until then, so this is a safety belt rather than a leak risk.
    // CI disables it (placeholder VPN credentials never turn healthy).
    const gluetunNamespace = config.waitForHealthy
      ? yield* WaitForHealthy("wait-gluetun-healthy", {
          name: "gluetun",
          container: gluetun.id,
        })
      : gluetun.id;

    // https://docs.linuxserver.io/images/docker-qbittorrent
    // No ports of its own: it shares gluetun's network namespace, and
    // gluetun publishes 8080 (qBittorrent's WebUI) on the LAN.
    yield* Docker.Container("qbittorrent", {
      name: "qbittorrent",
      image: yield* image(
        config,
        "qbittorrent-image",
        "lscr.io/linuxserver/qbittorrent",
        "latest",
      ),
      restart: "unless-stopped",
      labels: { "estebarr.managed": "true", "estebarr.network-migration": "2027-01-01" },
      networkMode: { container: gluetunNamespace },
      environment: lsioEnv(config, config.puid.qbittorrent, {
        UMASK: "002",
        WEBUI_PORT: "8080",
      }),
      volumes: [
        { hostPath: "/config/qbittorrent-config", containerPath: "/config" },
        { hostPath: "/data/torrents", containerPath: "/data/torrents" },
        { hostPath: "/data", containerPath: "/data" },
      ],
      start: true,
    });

    // VPN watchdog: keeps port forwarding and qBittorrent in sync.
    // `GLUETUN_API_KEY` was previously hardcoded in the Compose file; it now
    // lives in `.env` and is shared by gluetun and the watchdog.
    yield* Docker.Container("gluetun-qbt-watchdog", {
      name: "gluetun-qbt-watchdog",
      image: yield* image(
        config,
        "watchdog-image",
        "ghcr.io/brunoorsolon/gluetun-qbt-watchdog",
        "latest",
      ),
      restart: "unless-stopped",
      labels: { "estebarr.managed": "true", "estebarr.network-migration": "2027-01-01" },
      networks: [{ name: network }],
      volumes: [
        { hostPath: "/var/run/docker.sock", containerPath: "/var/run/docker.sock" },
        // Persistent recovery state (port-sync counters, VPN restart budget,
        // cooldowns). If it ever becomes corrupt (e.g. after a disk-full
        // event), reset by deleting the file:
        //   docker run --rm -v /config/gluetun-qbt-watchdog-state:/state busybox rm /state/recovery.state
        { hostPath: "/config/gluetun-qbt-watchdog-state", containerPath: "/state" },
      ],
      environment: {
        GLUETUN_CONTAINER_NAME: "gluetun",
        GLUETUN_API: "http://gluetun:8000",
        GLUETUN_API_KEY: config.gluetunApiKey,
        QBT_CONTAINER_NAME: "qbittorrent",
        QBT_API: `http://${config.qbt.user}:${config.qbt.password}@gluetun:8080`,
        QBT_API_KEY: config.qbt.apiKey,
        QBT_AUTH_MODE: "password",
        QBT_USER: config.qbt.user,
        QBT_PASS: config.qbt.password,
        CHECK_INTERVAL: "60",
        HEARTBEAT_CYCLE_FREQUENCY: "10",
        MAX_RESTART_WAIT: "120",
      },
      start: true,
    });
  });
