import * as Docker from "@alchemy.run/docker";
import { Action } from "alchemy";
import * as Data from "effect/Data";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { EstebarrConfig } from "../config.ts";

/** Raised when a dependency never reports a healthy Docker healthcheck in time. */
export class HealthTimeoutError extends Data.TaggedError("HealthTimeoutError")<{
  readonly container: string;
  readonly timeout: Duration.Input;
}> {}

/**
 * Apply-time health gate — Compose's `depends_on: { condition:
 * service_healthy }`.
 *
 * It must be an `Alchemy.Action`, not a plain Effect: the stack program runs
 * once to build the dependency graph, so an inline wait would poll during
 * plan, before anything is applied. An Action runs during apply, after the
 * gated container is created and started, and only when its input changed.
 *
 * The gated container's id flows in as an input (creating the dependency
 * edge); the output passes that id through, so a downstream resource that
 * consumes the output is ordered after the gate:
 *
 * ```ts
 * const donor = yield* Docker.Container("gluetun", { ... });
 * const gatedDonor = yield* WaitForHealthy("wait-gluetun", {
 *   name: "gluetun",
 *   container: donor.id,
 * });
 * yield* Docker.Container("qbittorrent", {
 *   networkMode: { container: gatedDonor },
 * });
 * ```
 *
 * Only gate containers that have a healthcheck (from the image or props);
 * containers without one never report healthy and time out.
 */
export const WaitForHealthy = Action(
  "WaitForHealthy",
  Effect.gen(function* () {
    const docker = yield* Docker.Docker;
    return Effect.fn(function* (input: {
      /** Container name to inspect (for readable errors and probes). */
      name: string;
      /** Container id; an Output during construction, resolved at apply. */
      container: string;
      /** Total time to wait for the container to report healthy. @default "5 minutes" */
      timeout?: Duration.Input;
      /** Time between health probes. @default "5 seconds" */
      interval?: Duration.Input;
    }) {
      const timeout = input.timeout ?? "5 minutes";
      const interval = input.interval ?? "5 seconds";
      const attempts = Math.max(
        1,
        Math.floor(Duration.toMillis(timeout) / Duration.toMillis(interval)),
      );
      const probe = docker.container
        .inspect(input.name, undefined)
        .pipe(
          Effect.option,
          Effect.map(
            (state) =>
              Option.isSome(state) &&
              state.value.State.Health?.Status === "healthy",
          ),
        );
      const loop = (attempt: number): Effect.Effect<void, HealthTimeoutError> =>
        Effect.gen(function* () {
          if (yield* probe) return;
          if (attempt >= attempts) {
            return yield* new HealthTimeoutError({
              container: input.name,
              timeout,
            });
          }
          yield* Effect.sleep(interval);
          yield* loop(attempt + 1);
        });
      yield* loop(0);
      return input.container;
    });
  }),
);

/**
 * Standard LinuxServer.io-style environment shared by the *arr images.
 * Some images take `UMASK`, tdarr takes `UMASK_SET`, others neither — pass
 * the extras per service exactly as the Compose file did.
 */
export const lsioEnv = (
  config: EstebarrConfig,
  puid: number,
  extra: Record<string, string> = {},
): Record<string, string> => ({
  PUID: String(puid),
  PGID: String(config.pgid),
  TZ: config.timezone,
  ...extra,
});

/**
 * Declare a remote image. With `PULL_IMAGES=false` (the default) deploys
 * reuse the copy the engine already has under the tag and pull only when it
 * is missing; `PULL_IMAGES=true` re-pulls and recreates containers whose
 * image changed — the `docker compose pull && docker compose up -d` flow.
 */
export const image = (
  config: EstebarrConfig,
  id: string,
  name: string,
  tag: string,
) => Docker.RemoteImage(id, { name, tag, alwaysPull: config.pullImages });
