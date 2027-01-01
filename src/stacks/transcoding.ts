import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";

import type { EstebarrConfig } from "../config.ts";
import { image, lsioEnv } from "../lib/docker.ts";

export interface TranscodingDeps {
  config: EstebarrConfig;
}

/**
 * Distributed transcoding: the tdarr server and its internal node. The node
 * shares the server's network namespace. Like the Compose file's explicit
 * `network_mode: bridge`, the server is left on Docker's default bridge
 * (no `networks` attachment) and publishes its three ports directly.
 */
export const deployTranscoding = ({ config }: TranscodingDeps) =>
  Effect.gen(function* () {
    const tdarr = yield* Docker.Container("tdarr", {
      name: "tdarr",
      image: yield* image(config, "tdarr-image", "ghcr.io/haveagitgat/tdarr", "latest"),
      restart: "unless-stopped",
      labels: { "estebarr.managed": "true" },
      ports: [
        { external: 8265, internal: 8265 }, // webUI
        { external: 8266, internal: 8266 }, // server
        { external: 8267, internal: 8267 }, // internal node
      ],
      environment: lsioEnv(config, config.puid.tdarr, {
        UMASK_SET: "002",
        serverIP: "127.0.0.1",
        serverPort: "8266",
        webUIPort: "8265",
        internalNode: "true",
        inContainer: "true",
        nodeName: "MyInternalNode",
      }),
      volumes: [
        { hostPath: "/config/tdarr-server-config", containerPath: "/app/server" },
        { hostPath: "/config/tdarr-server-config", containerPath: "/app/configs" },
        { hostPath: "/config/tdarr-server-config/logs", containerPath: "/app/logs" },
        { hostPath: "/data/media", containerPath: "/media" },
        { hostPath: "/transcode_cache", containerPath: "/temp" },
      ],
      start: true,
    });

    yield* Docker.Container("tdarr-node", {
      name: "tdarr-node",
      image: yield* image(
        config,
        "tdarr-node-image",
        "ghcr.io/haveagitgat/tdarr_node",
        "latest",
      ),
      restart: "unless-stopped",
      labels: { "estebarr.managed": "true" },
      networkMode: { container: tdarr.id },
      environment: lsioEnv(config, config.puid.tdarrNode, {
        UMASK_SET: "002",
        nodeName: "MainNode",
        serverIP: "0.0.0.0",
        serverPort: "8266",
        inContainer: "true",
      }),
      volumes: [
        { hostPath: "/config/tdarr-client-config", containerPath: "/app/configs" },
        { hostPath: "/config/tdarr-client-config/logs", containerPath: "/app/logs" },
        { hostPath: "/data/media", containerPath: "/media" },
        { hostPath: "/transcode_cache", containerPath: "/temp" },
      ],
      start: true,
    });
  });
