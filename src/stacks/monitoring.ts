import * as Docker from "@alchemy.run/docker";
import { adopt } from "alchemy/AdoptPolicy";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import type { StackConfig } from "../config.ts";
import { image, WaitForHealthy } from "../lib/docker.ts";

export interface MonitoringDeps {
  config: StackConfig;
}

/**
 * Plex monitoring: Tracearr in the recommended three-container deployment
 * (app, TimescaleDB, Redis) on its own bridge network.
 *
 * The three named volumes are adopted from the Compose project by their
 * physical names — the database, its backups, and the Redis AOF never move
 * or get rewritten — and retained, so even `alchemy destroy` cannot delete
 * them. Aliases keep the internal hostnames (`tracearr-db`, `tracearr-redis`)
 * that the app's DATABASE_URL/REDIS_URL use.
 */
export const deployMonitoring = ({ config }: MonitoringDeps) =>
  Effect.gen(function* () {
    // Renamed physically with the project (was ezarr_tracearr-network).
    // The tracearr containers moved with their rename, so the old network
    // was empty and alchemy removed it in the same migration.
    const network = yield* Docker.Network("monitoring-network", {
      name: "estebarr_tracearr-network",
    }).pipe(adopt(true));

    const backups = yield* Docker.Volume("tracearr-backups-volume", {
      name: "ezarr_tracearr_backups",
    }).pipe(adopt(true), RemovalPolicy.retain());
    const dbData = yield* Docker.Volume("tracearr-db-volume", {
      name: "ezarr_tracearr_db",
    }).pipe(adopt(true), RemovalPolicy.retain());
    const redisData = yield* Docker.Volume("tracearr-redis-volume", {
      name: "ezarr_tracearr_redis",
    }).pipe(adopt(true), RemovalPolicy.retain());

    const dbPassword = config.tracearr.dbPassword;

    const db = yield* Docker.Container("tracearr-db", {
      name: "estebarr-tracearr-db",
      image: yield* image(
        config,
        "tracearr-db-image",
        "timescale/timescaledb-ha",
        "pg18.4-ts2.29.1",
      ),
      restart: "unless-stopped",
      labels: { "estebarr.managed": "true" },
      networks: [{ name: network.name, aliases: ["tracearr-db"] }],
      command: [
        "postgres",
        "-c",
        "timescaledb.license=timescale",
        "-c",
        "timescaledb.max_tuples_decompressed_per_dml_transaction=100000",
        "-c",
        "max_locks_per_transaction=4096",
        "-c",
        "timescaledb.telemetry_level=off",
        "-c",
        "max_connections=150",
      ],
      sharedMemorySize: "512m",
      ulimits: { nofile: { soft: 65536, hard: 65536 } },
      volumes: [{ hostPath: dbData.name, containerPath: "/home/postgres/pgdata/data" }],
      environment: {
        POSTGRES_USER: "tracearr",
        POSTGRES_DB: "tracearr",
        POSTGRES_PASSWORD: dbPassword,
      },
      healthcheck: {
        cmd: ["CMD-SHELL", "pg_isready -U tracearr"],
        interval: "10 seconds",
        timeout: "5 seconds",
        retries: 5,
      },
      start: true,
    });

    const redis = yield* Docker.Container("tracearr-redis", {
      name: "estebarr-tracearr-redis",
      image: yield* image(config, "tracearr-redis-image", "redis", "8-alpine"),
      restart: "unless-stopped",
      labels: { "estebarr.managed": "true" },
      networks: [{ name: network.name, aliases: ["tracearr-redis"] }],
      command: ["redis-server", "--appendonly", "yes"],
      volumes: [{ hostPath: redisData.name, containerPath: "/data" }],
      healthcheck: {
        cmd: ["CMD", "redis-cli", "ping"],
        interval: "10 seconds",
        timeout: "5 seconds",
        retries: 5,
      },
      start: true,
    });

    // Compose gated tracearr on both dependencies reporting healthy. The
    // gates are apply-time Actions; tracearr consumes their outputs as label
    // values, which orders it after the checks (label values are container
    // metadata only — the app never sees them). CI disables the gates.
    const dbHealthy = config.waitForHealthy
      ? yield* WaitForHealthy("wait-tracearr-db-healthy", {
          name: "estebarr-tracearr-db",
          container: db.id,
        })
      : "ungated";
    const redisHealthy = config.waitForHealthy
      ? yield* WaitForHealthy("wait-tracearr-redis-healthy", {
          name: "estebarr-tracearr-redis",
          container: redis.id,
        })
      : "ungated";

    yield* Docker.Container("tracearr", {
      name: "estebarr-tracearr",
      image: yield* image(
        config,
        "tracearr-image",
        "ghcr.io/connorgallopo/tracearr",
        "latest",
      ),
      restart: "unless-stopped",
      networks: [{ name: network.name, aliases: ["tracearr"] }],
      labels: {
        "estebarr.managed": "true",
        "estebarr.healthy-gate.db": dbHealthy,
        "estebarr.healthy-gate.redis": redisHealthy,
      },
      ports: [{ external: config.tracearr.port, internal: 3000 }],
      volumes: [{ hostPath: backups.name, containerPath: "/data/backup" }],
      environment: {
        TZ: config.timezone,
        NODE_ENV: "production",
        HOST: "0.0.0.0",
        DATABASE_URL: `postgres://tracearr:${Redacted.value(dbPassword)}@tracearr-db:5432/tracearr`,
        REDIS_URL: "redis://tracearr-redis:6379",
        JWT_SECRET: config.tracearr.jwtSecret,
        COOKIE_SECRET: config.tracearr.cookieSecret,
      },
      start: true,
    });

    return { tracearrPort: config.tracearr.port };
  });
