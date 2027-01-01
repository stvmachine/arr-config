import * as Alchemy from "alchemy";
import { adopt } from "alchemy/AdoptPolicy";
import { renamedFrom } from "alchemy";
import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";

import { EstebarrConfig } from "./src/config.ts";
import { CheckHostPins } from "./src/lib/host-pins.ts";
import { deployArr } from "./src/stacks/arr.ts";
import { deployMediaTools } from "./src/stacks/media-tools.ts";
import { deployMonitoring } from "./src/stacks/monitoring.ts";
import { deployTranscoding } from "./src/stacks/transcoding.ts";
import { deployVpnTorrent } from "./src/stacks/vpn-torrent.ts";

/**
 * Estebarr media stack — https://alchemy.run
 *
 * Deploy with `pnpm alchemy deploy`; preview with `pnpm plan`. All state
 * lives in `.alchemy/` (back it up together with `.env`). Every container
 * keeps the name it had under Docker Compose, so `docker exec`, `docker
 * logs` and `docker restart` muscle memory keep working.
 *
 * Image updates are opt-in: `PULL_IMAGES=true pnpm alchemy deploy` is the
 * old `docker compose pull && docker compose up -d`.
 */
export default Alchemy.Stack(
  "estebarr",
  {
    providers: Docker.providers(),
    state: Alchemy.localState(),
  },
  Effect.gen(function* () {
    const config = yield* EstebarrConfig;

    // Host-level sanity check (warning only): the /etc/hosts ErsatzTV pins
    // that native Plex depends on (ADR-007/008). The timestamp input makes
    // the Action re-run on every deploy; Tailscale rotates the funnel
    // ingress independently of deploys.
    if (config.checkHostsPins) {
      yield* CheckHostPins("check-ersatztv-host-pins", {
        at: new Date().toISOString(),
      });
    }

    // Shared bridge network, same physical name the Compose project used,
    // adopted so the cutover deploy succeeds even if `docker compose down`
    // leaves the network behind (an external container attached to it).
    // Renamed from the ezarr-network logical id with the estebarr rename;
    // the physical name (ezarr_default) deliberately keeps its history.
    const network = yield* Docker.Network("estebarr-network", {
      name: "ezarr_default",
    }).pipe(adopt(true), renamedFrom("ezarr-network"));

    if (config.enable.vpnTorrent) {
      yield* deployVpnTorrent({ config, network: network.name });
    }
    if (config.enable.arr) {
      yield* deployArr({ config, network: network.name });
    }
    if (config.enable.mediaTools) {
      yield* deployMediaTools({ config, network: network.name });
    }
    if (config.enable.transcoding) {
      yield* deployTranscoding({ config });
    }
    const monitoring = config.enable.monitoring
      ? yield* deployMonitoring({ config })
      : undefined;

    return {
      urls: {
        qbittorrent: "http://<server-ip>:8080",
        sonarr: "http://<server-ip>:8989",
        radarr: "http://<server-ip>:7878",
        prowlarr: "http://<server-ip>:9696",
        seerr: "http://<server-ip>:5055",
        bazarr: "http://<server-ip>:6767",
        tdarr: "http://<server-ip>:8265",
        ersatztv: "http://<server-ip>:8409",
        audiobookshelf: "http://<server-ip>:13378",
        tracearr: monitoring
          ? `http://<server-ip>:${monitoring.tracearrPort}`
          : undefined,
      },
    };
  }),
);
