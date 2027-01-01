import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

/**
 * Estebarr configuration, read from the environment at deploy time.
 *
 * Alchemy's default secret provider loads the shell environment plus the
 * `.env` file next to `alchemy.run.ts`, so the existing Compose `.env` keeps
 * working unchanged. Defaults mirror `.env.sample`; secrets use
 * `Config.Redacted` so values never appear in logs, traces, or CLI arguments.
 */

/** A secret that may be absent from `.env`, defaulting to an empty value. */
const optionalSecret = (name: string) =>
  Config.Redacted(name).pipe(
    Config.option,
    Config.map(Option.getOrElse(() => Redacted.make(""))),
  );

/** Integer `.env` key with its `.env.sample` default. */
const int = (name: string, fallback: number) =>
  Config.Int(name).pipe(Config.withDefault(fallback));

/** Boolean `.env` key with a default. */
const flag = (name: string, fallback: boolean) =>
  Config.Boolean(name).pipe(Config.withDefault(fallback));

export const EstebarrConfig = Effect.gen(function* () {
  return {
    /**
     * Pull images on every deploy (the `docker compose pull` equivalent).
     * With `false`, deploys reuse whatever the engine already has under each
     * tag, so updates are always a deliberate `PULL_IMAGES=true` deploy.
     */
    pullImages: yield* flag("PULL_IMAGES", false),

    /**
     * Gate dependants on Docker healthchecks (Compose's
     * `depends_on: { condition: service_healthy }`). CI sets this to `false`
     * because the throwaway `.env` has placeholder VPN credentials that never
     * turn healthy.
     */
    waitForHealthy: yield* flag("WAIT_FOR_HEALTHY", true),

    /**
     * Verify the /etc/hosts ErsatzTV pins (ADR-007 funnel ingress, ADR-008
     * bare-name tailnet pin) at deploy time and warn when they are missing
     * or stale. The pins live on the Plex host and are repaired with
     * scripts/add-estebarr-hosts.sh. CI sets this to false.
     */
    checkHostsPins: yield* flag("CHECK_HOSTS_PINS", true),

    /** Stack toggles, replacing Compose's "comment out the include". */
    enable: {
      vpnTorrent: yield* flag("ENABLE_VPN_TORRENT", true),
      arr: yield* flag("ENABLE_ARR", true),
      mediaTools: yield* flag("ENABLE_MEDIA_TOOLS", true),
      transcoding: yield* flag("ENABLE_TRANSCODING", true),
      monitoring: yield* flag("ENABLE_MONITORING", true),
      /** The Readarr pair is disabled by default, as it was commented out in Compose. */
      readarr: yield* flag("ENABLE_READARR", false),
    },

    /** Shared settings. */
    timezone: yield* Config.String("TIMEZONE"),
    pgid: yield* int("PGID", 13000),

    /** Per-service user IDs, matching the users `setup.sh` creates on Linux hosts. */
    puid: {
      gluetun: yield* int("PUID_GLUETUN", 13031),
      qbittorrent: yield* int("PUID_QBITTORRENT", 13032),
      sonarr: yield* int("PUID_SONARR", 13001),
      radarr: yield* int("PUID_RADARR", 13002),
      recyclarr: yield* int("PUID_RECYCLARR", 13003),
      prowlarr: yield* int("PUID_PROWLARR", 13006),
      seerr: yield* int("PUID_SEERR", 13008),
      bazarr: yield* int("PUID_BAZARR", 13009),
      tdarr: yield* int("PUID_TDARR", 13010),
      tdarrNode: yield* int("PUID_TDARR_NODE", 13011),
      ersatztv: yield* int("PUID_ERSATZTV", 13012),
      audiobookshelf: yield* int("PUID_AUDIOBOOKSHELF", 13013),
      readarr: yield* int("PUID_READARR", 13004),
      readarrAudiobooks: yield* int("PUID_READARR_AUDIOBOOKS", 13005),
    },

    /** ProtonVPN WireGuard credentials for gluetun. */
    vpn: {
      endpointIp: yield* Config.String("VPN_ENDPOINT_IP"),
      endpointPort: yield* Config.Int("VPN_ENDPOINT_PORT"),
      wireguardPublicKey: yield* Config.Redacted("WIREGUARD_PUBLIC_KEY"),
      wireguardPrivateKey: yield* Config.Redacted("WIREGUARD_PRIVATE_KEY"),
      wireguardAddresses: yield* Config.String("WIREGUARD_ADDRESSES"),
    },

    /** Gluetun control-server API key, shared with the watchdog. */
    gluetunApiKey: yield* Config.Redacted("GLUETUN_API_KEY"),

    /** qBittorrent credentials used by the watchdog (defaults preserve the
     *  values that were previously hardcoded in the Compose file). */
    qbt: {
      user: yield* Config.String("QBT_USER").pipe(Config.withDefault("admin")),
      password: yield* Config.String("QBT_PASS").pipe(Config.withDefault("adminadmin")),
      apiKey: yield* Config.String("QBT_API_KEY").pipe(Config.withDefault("")),
    },

    /** Tailscale auth keys; empty means authenticate once via the login URL
     *  printed in `docker logs tailscale-*`. */
    tailscale: {
      audiobookshelfAuthKey: yield* optionalSecret("TS_AUTHKEY_AUDIOBOOKSHELF"),
      ersatztvAuthKey: yield* optionalSecret("TS_AUTHKEY_ERZATV"),
    },

    /** Tracearr secrets. The database password is baked into the existing
     *  TimescaleDB volume, so keep the generated value in `.env`. */
    tracearr: {
      dbPassword: yield* Config.Redacted("TRACEARR_DB_PASSWORD"),
      jwtSecret: yield* Config.Redacted("TRACEARR_JWT_SECRET"),
      cookieSecret: yield* Config.Redacted("TRACEARR_COOKIE_SECRET"),
      port: yield* int("TRACEARR_PORT", 3000),
    },
  };
});

export type EstebarrConfig = Effect.Success<typeof EstebarrConfig>;
