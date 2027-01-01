import * as Docker from "@alchemy.run/docker";
import type { Input } from "alchemy";
import * as Effect from "effect/Effect";

import type { StackConfig } from "../config.ts";
import { image, lsioEnv } from "../lib/docker.ts";

export interface ArrDeps {
  config: StackConfig;
  /** Shared bridge network name (the Compose project's `ezarr_default`). */
  network: Input<string>;
}

/**
 * The *arr stack: Sonarr, Radarr and Prowlarr on the shared network, plus
 * the two Tailscale sidecar pairs. Each sidecar owns a network namespace
 * that its payload container joins via `networkMode`, so the payload stays
 * reachable on the LAN through the sidecar's published port and on the
 * tailnet under its MagicDNS name.
 */
export const deployArr = ({ config, network }: ArrDeps) =>
  Effect.gen(function* () {
    // ------------------------------------------------------------------ *arr
    const sysctls = { "net.ipv6.conf.all.disable_ipv6": "1" } as const;

    yield* Docker.Container("sonarr", {
      name: "sonarr",
      image: yield* image(config, "sonarr-image", "lscr.io/linuxserver/sonarr", "latest"),
      restart: "unless-stopped",
      labels: { "estebarr.managed": "true", "estebarr.network-migration": "2027-01-01" },
      networks: [{ name: network, aliases: ["sonarr"] }],
      sysctls,
      environment: lsioEnv(config, config.puid.sonarr, { UMASK: "002" }),
      volumes: [
        { hostPath: "/config/sonarr-config", containerPath: "/config" },
        { hostPath: "/data", containerPath: "/data" },
      ],
      ports: [{ external: 8989, internal: 8989 }],
      start: true,
    });

    yield* Docker.Container("radarr", {
      name: "radarr",
      image: yield* image(config, "radarr-image", "lscr.io/linuxserver/radarr", "latest"),
      restart: "unless-stopped",
      labels: { "estebarr.managed": "true", "estebarr.network-migration": "2027-01-01" },
      networks: [{ name: network, aliases: ["radarr"] }],
      sysctls,
      environment: lsioEnv(config, config.puid.radarr, { UMASK: "002" }),
      volumes: [
        { hostPath: "/config/radarr-config", containerPath: "/config" },
        { hostPath: "/data", containerPath: "/data" },
      ],
      ports: [{ external: 7878, internal: 7878 }],
      start: true,
    });

    yield* Docker.Container("prowlarr", {
      name: "prowlarr",
      image: yield* image(config, "prowlarr-image", "lscr.io/linuxserver/prowlarr", "latest"),
      restart: "unless-stopped",
      labels: { "estebarr.managed": "true", "estebarr.network-migration": "2027-01-01" },
      networks: [{ name: network, aliases: ["prowlarr"] }],
      sysctls,
      environment: lsioEnv(config, config.puid.prowlarr, { UMASK: "002" }),
      volumes: [{ hostPath: "/config/prowlarr-config", containerPath: "/config" }],
      ports: [{ external: 9696, internal: 9696 }],
      start: true,
    });

    // ----------------------------------------------- ErsatzTV via Tailscale
    // Reasoning: docs/adr/ADR-002-route-ersatztv-through-tailscale.md
    const tailscaleErsatztv = yield* Docker.Container("tailscale-ersatztv", {
      name: "tailscale-ersatztv",
      image: yield* image(
        config,
        "tailscale-image",
        "tailscale/tailscale",
        "latest",
      ),
      restart: "unless-stopped",
      labels: { "estebarr.managed": "true", "estebarr.network-migration": "2027-01-01" },
      capAdd: ["NET_ADMIN", "SYS_MODULE"],
      networks: [{ name: network }],
      ports: [{ external: 8409, internal: 8409 }],
      volumes: [
        {
          hostPath: "/config/tailscale-ersatztv-config",
          containerPath: "/var/lib/tailscale",
        },
        { hostPath: "/dev/net/tun", containerPath: "/dev/net/tun" },
      ],
      environment: {
        TS_STATE_DIR: "/var/lib/tailscale",
        TS_AUTHKEY: config.tailscale.ersatztvAuthKey,
        TS_AUTH_ONCE: "true",
        TS_HOSTNAME: "ersatztv",
        TZ: config.timezone,
      },
      start: true,
    });

    // Maintained image namespace: the old jasongdove/* tags are frozen at
    // v26.3.0 — docs/adr/ADR-004-upgrade-ersatztv-image.md
    yield* Docker.Container("ersatztv", {
      name: "ersatztv",
      image: yield* image(config, "ersatztv-image", "ersatztv/legacy", "latest"),
      restart: "unless-stopped",
      labels: { "estebarr.managed": "true", "estebarr.network-migration": "2027-01-01" },
      networkMode: { container: tailscaleErsatztv.id },
      environment: lsioEnv(config, config.puid.ersatztv),
      // RAM scratch for transcode files (official compose sample does this).
      tmpfs: [{ path: "/transcode" }],
      volumes: [
        // The maintained image still detects the legacy config path.
        {
          hostPath: "/config/ersatztv-config",
          containerPath: "/root/.local/share/ersatztv",
        },
        { hostPath: "/data", containerPath: "/data", readOnly: true },
      ],
      start: true,
    });

    // HDTC tune shim — ETV advertises itself to Plex as an HDTC-2US but never
    // implements /auto, so this nginx answers the HDTC URL with ETV's working
    // direct TS endpoint. Reversible: remove and re-add the DVR in Plex.
    // Reasoning: docs/adr/ADR-008-restore-plex-tuner-hdtc-shim.md
    yield* Docker.Container("ersatztv-hdhr", {
      name: "ersatztv-hdhr",
      image: yield* image(config, "nginx-image", "nginx", "alpine"),
      restart: "unless-stopped",
      labels: { "estebarr.managed": "true", "estebarr.network-migration": "2027-01-01" },
      networkMode: { container: tailscaleErsatztv.id },
      volumes: [
        {
          hostPath: "/config/ersatztv-hdhr-config/nginx.conf",
          containerPath: "/etc/nginx/conf.d/default.conf",
          readOnly: true,
        },
      ],
      start: true,
    });

    // ------------------------------------- Audiobookshelf via Tailscale
    const tailscaleAudiobookshelf = yield* Docker.Container("tailscale-audiobookshelf", {
      name: "tailscale-audiobookshelf",
      image: yield* image(
        config,
        "tailscale-audiobookshelf-image",
        "tailscale/tailscale",
        "latest",
      ),
      restart: "unless-stopped",
      labels: { "estebarr.managed": "true", "estebarr.network-migration": "2027-01-01" },
      capAdd: ["NET_ADMIN", "SYS_MODULE"],
      networks: [{ name: network }],
      ports: [{ external: 13378, internal: 80 }],
      volumes: [
        {
          hostPath: "/config/tailscale-audiobookshelf-config",
          containerPath: "/var/lib/tailscale",
        },
        { hostPath: "/dev/net/tun", containerPath: "/dev/net/tun" },
      ],
      environment: {
        TS_STATE_DIR: "/var/lib/tailscale",
        TS_AUTHKEY: config.tailscale.audiobookshelfAuthKey,
        TS_AUTH_ONCE: "true",
        TS_HOSTNAME: "audiobookshelf",
        TZ: config.timezone,
      },
      start: true,
    });

    yield* Docker.Container("audiobookshelf", {
      name: "audiobookshelf",
      image: yield* image(
        config,
        "audiobookshelf-image",
        "ghcr.io/advplyr/audiobookshelf",
        "latest",
      ),
      restart: "unless-stopped",
      labels: { "estebarr.managed": "true", "estebarr.network-migration": "2027-01-01" },
      networkMode: { container: tailscaleAudiobookshelf.id },
      environment: lsioEnv(config, config.puid.audiobookshelf),
      volumes: [
        { hostPath: "/data/audiobooks", containerPath: "/audiobooks" },
        { hostPath: "/data/podcasts", containerPath: "/podcasts" },
        { hostPath: "/config/audiobookshelf-config", containerPath: "/config" },
        { hostPath: "/data/metadata", containerPath: "/metadata" },
      ],
      start: true,
    });

    // ------------------------------------------------------- optional Readarr
    // Disabled by default (ENABLE_READARR), matching the commented-out
    // services in the old Compose file.
    if (config.enable.readarr) {
      yield* Docker.Container("readarr-ebooks", {
        name: "readarr_ebooks",
        image: yield* image(
          config,
          "readarr-image",
          "lscr.io/linuxserver/readarr",
          "develop",
        ),
        restart: "unless-stopped",
        networks: [{ name: network, aliases: ["readarr_ebooks"] }],
        environment: lsioEnv(config, config.puid.readarr, { UMASK: "002" }),
        volumes: [
          { hostPath: "/config/readarr-config", containerPath: "/config" },
          { hostPath: "/data", containerPath: "/data" },
        ],
        ports: [{ external: 8787, internal: 8787 }],
        start: true,
      });

      yield* Docker.Container("readarr-audiobooks", {
        name: "readarr_audiobooks",
        image: yield* image(
          config,
          "readarr-audiobooks-image",
          "lscr.io/linuxserver/readarr",
          "develop",
        ),
        restart: "unless-stopped",
        networks: [{ name: network, aliases: ["readarr_audiobooks"] }],
        environment: lsioEnv(config, config.puid.readarrAudiobooks, {
          UMASK: "002",
        }),
        volumes: [
          {
            hostPath: "/config/readarr-audiobooks-config",
            containerPath: "/config",
          },
          { hostPath: "/data", containerPath: "/data" },
        ],
        ports: [{ external: 8788, internal: 8787 }],
        start: true,
      });
    }
  });
