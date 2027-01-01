import { execFile } from "node:child_process";
import { Action } from "alchemy";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/**
 * The /etc/hosts pins that scripts/add-estebarr-hosts.sh maintains on the Plex
 * host, for native Plex (not for anything in this stack):
 *
 * - Funnel ingress pin (ADR-007): Plex 1.43.5+ refuses to proxy XMLTV artwork
 *   whose URL resolves into private/CGNAT space, so the funnel FQDN must
 *   resolve to the PUBLIC ingress.
 * - Bare-name pin (ADR-008): Plex's HDTC tuner traffic uses
 *   http://ersatztv:5004, which must land on the tailnet IP — the MagicDNS
 *   search domain would otherwise send the bare name to the funnel pin.
 *
 * Tailscale rotates the funnel ingress IPs independently of deploys, so the
 * pin can silently go stale and Live TV artwork goes black. This check runs
 * at apply time and warns loudly when the pins are missing or stale; the
 * sudo script remains the repair tool. The mutating script cannot be an
 * Alchemy resource: /etc/hosts is host-level (outside the Docker engine),
 * the pins need sudo, and their inputs rotate outside the deploy model.
 *
 * Set CHECK_HOSTS_PINS=false to skip (CI does: no pins, no tailnet).
 */
const FUNNEL_FQDN = "ersatztv.tail27222.ts.net";
const BARE_NAME = "ersatztv";
const TAILNET_IP = "100.124.254.102";

const isIPv4 = (value: string) => /^\d+\.\d+\.\d+\.\d+$/.test(value);

const digFunnelIngress = () =>
  Effect.tryPromise<string[]>(() =>
    new Promise((resolve, reject) => {
      execFile(
        "dig",
        ["+short", "@1.1.1.1", FUNNEL_FQDN],
        { timeout: 5000 },
        (error, stdout) => {
          const ips = String(stdout)
            .split("\n")
            .map((line) => line.trim())
            .filter(isIPv4);
          if (error || ips.length === 0) reject(new Error(String(error)));
          else resolve(ips);
        },
      );
    }),
  ).pipe(Effect.option);

const readHostsFile = () =>
  Effect.tryPromise(() =>
    import("node:fs/promises").then((fs) => fs.readFile("/etc/hosts", "utf8")),
  ).pipe(Effect.option);

/**
 * Deploy-time verification of the /etc/hosts ErsatzTV pins. Never fails —
 * every problem degrades to a warning that names the fix.
 *
 * The `at` input is a timestamp, so it differs from the persisted state on
 * every deploy and the body re-runs each time (Actions otherwise only run
 * when an input changes, and Tailscale's DNS is not an Alchemy input).
 */
export const CheckHostPins = Action(
  "CheckHostPins",
  (input: { at: string }) =>
    Effect.gen(function* () {
      // The check reads the deploy machine's /etc/hosts; it assumes deploys
      // run on the Plex host, which is how this stack is operated (the
      // engine is the local Docker context).
      const hostsOption = yield* readHostsFile();
      if (Option.isNone(hostsOption)) {
        yield* Effect.logWarning(
          "[check-ersatztv-host-pins] could not read /etc/hosts — skipping the ADR-007/008 pin check",
        );
        return;
      }
      const lines = hostsOption.value
        .split("\n")
        .filter((line) => !line.trim().startsWith("#"));

      // Funnel ingress pin (ADR-007).
      const pinnedIps = lines
        .filter((line) => line.includes(FUNNEL_FQDN))
        .flatMap((line) => line.trim().split(/\s+/))
        .filter(isIPv4);
      if (pinnedIps.length === 0) {
        yield* Effect.logWarning(
          `[check-ersatztv-host-pins] /etc/hosts has no pin for ${FUNNEL_FQDN} — Plex Live TV artwork will be black (ADR-007). Run scripts/add-estebarr-hosts.sh`,
        );
      } else {
        const ingressOption = yield* digFunnelIngress();
        if (Option.isNone(ingressOption)) {
          yield* Effect.logWarning(
            `[check-ersatztv-host-pins] could not resolve the current funnel ingress with dig — pin present (${pinnedIps.join(", ")}), staleness unknown. Refresh hint: dig +short @1.1.1.1 ${FUNNEL_FQDN}`,
          );
        } else if (!ingressOption.value.some((ip) => pinnedIps.includes(ip))) {
          yield* Effect.logWarning(
            `[check-ersatztv-host-pins] /etc/hosts pins ${FUNNEL_FQDN} to ${pinnedIps.join(", ")}, but the current funnel ingress is ${ingressOption.value.join(", ")} — Tailscale rotated the ingress and Live TV artwork is likely black (ADR-007). Run scripts/add-estebarr-hosts.sh`,
          );
        } else {
          yield* Effect.log(
            `[check-ersatztv-host-pins] funnel pin is current (${pinnedIps.join(", ")})`,
          );
        }
      }

      // Bare-name pin (ADR-008).
      const barePinned = lines.some(
        (line) =>
          line.trim().startsWith(TAILNET_IP) &&
          line.trim().split(/\s+/).slice(1).includes(BARE_NAME),
      );
      if (!barePinned) {
        yield* Effect.logWarning(
          `[check-ersatztv-host-pins] /etc/hosts has no ${TAILNET_IP} ${BARE_NAME} pin — Plex HDTC tunes will fail with "Could not tune channel" (ADR-008). Run scripts/add-estebarr-hosts.sh`,
        );
      } else {
        yield* Effect.log(
          `[check-ersatztv-host-pins] bare-name pin is present (${TAILNET_IP} ${BARE_NAME})`,
        );
      }
    }),
);
