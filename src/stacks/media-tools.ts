import * as Docker from "@alchemy.run/docker";
import type { Input } from "alchemy";
import * as Effect from "effect/Effect";

import type { StackConfig } from "../config.ts";
import { image, lsioEnv } from "../lib/docker.ts";

export interface MediaToolsDeps {
  config: StackConfig;
  /** Shared bridge network name (the Compose project's `ezarr_default`). */
  network: Input<string>;
}

/**
 * Media management tools: Seerr (requests), Bazarr (subtitles) and
 * Recyclarr (TRaSH-guide profile sync, kept alive as a sleep loop — see
 * docs/recyclarr.md).
 */
export const deployMediaTools = ({ config, network }: MediaToolsDeps) =>
  Effect.gen(function* () {
    yield* Docker.Container("seerr", {
      name: "seerr",
      image: yield* image(
        config,
        "seerr-image",
        "ghcr.io/seerr-team/seerr",
        "latest",
      ),
      restart: "unless-stopped",
      labels: { "estebarr.managed": "true", "estebarr.network-migration": "2027-01-01" },
      init: true,
      // Seerr's image is rootless by design: it ignores PUID/PGID env vars
      // and runs as the image's `node` user (uid 1000) unless Docker's
      // native --user is set (see their "Why Seerr Doesn't Support
      // PUID/PGID" post). Run it explicitly as the PUID_SEERR user so the
      // bind-mounted /config/seerr-config ownership matches on every
      // platform — on native Linux a mismatch crash-loops with EACCES on
      // mkdir /app/config/logs — and so image updates can't silently change
      // the runtime user. Docker Desktop (macOS) maps bind ownership
      // loosely, which is why this never surfaced locally.
      user: `${config.puid.seerr}:${config.pgid}`,
      networks: [{ name: network, aliases: ["seerr"] }],
      environment: { TZ: config.timezone },
      volumes: [{ hostPath: "/config/seerr-config", containerPath: "/app/config" }],
      ports: [{ external: 5055, internal: 5055 }],
      start: true,
    });

    yield* Docker.Container("bazarr", {
      name: "bazarr",
      image: yield* image(config, "bazarr-image", "lscr.io/linuxserver/bazarr", "latest"),
      restart: "unless-stopped",
      labels: { "estebarr.managed": "true", "estebarr.network-migration": "2027-01-01" },
      networks: [{ name: network, aliases: ["bazarr"] }],
      // TODO (carried over from Compose): DOCKER_MODS=
      // wayller/bazarr-mod-subsync:latest enables subsync for better
      // subtitle synchronization.
      environment: lsioEnv(config, config.puid.bazarr),
      volumes: [
        { hostPath: "/config/bazarr-config", containerPath: "/config" },
        { hostPath: "/data", containerPath: "/data" },
      ],
      ports: [{ external: 6767, internal: 6767 }],
      start: true,
    });

    yield* Docker.Container("recyclarr", {
      name: "recyclarr",
      image: yield* image(
        config,
        "recyclarr-image",
        "ghcr.io/recyclarr/recyclarr",
        "8",
      ),
      restart: "unless-stopped",
      labels: { "estebarr.managed": "true", "estebarr.network-migration": "2027-01-01" },
      networks: [{ name: network, aliases: ["recyclarr"] }],
      entrypoint: "/bin/sh",
      command: ["-c", "while true; do sleep 3600; done"],
      environment: lsioEnv(config, config.puid.recyclarr),
      volumes: [{ hostPath: "/config/recyclarr-config", containerPath: "/config" }],
      start: true,
    });
  });
