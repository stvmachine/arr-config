/**
 * Contract tests: the port from Docker Compose to Alchemy, as a machine-checked
 * spec. Each entry below is the expected configuration of one running
 * container, asserted via Alchemy's Docker service against the actual engine —
 * not against the code's intent. Green means the deployed reality matches this
 * table; the table is the single place to update when a service's contract
 * changes (test-first: edit the table, watch it go red, change the stack,
 * deploy, watch it go green).
 *
 * Runs anywhere the stack is deployed and a `.env` exists:
 *   - locally: `pnpm test` against the live engine
 *   - CI: after the ephemeral deploy, against the fresh engine
 *
 * Values sourced from `.env` (PUID/PGID/TZ, secrets) are asserted as key
 * presence, not values; only deterministic values are asserted verbatim.
 */
import { readFile } from "node:fs/promises";
import { NodeServices } from "@effect/platform-node";
import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect, it } from "vitest";

const DockerLayer = Layer.provide(Docker.DockerLive, NodeServices.layer);

const run = <A, E>(eff: Effect.Effect<A, E, Docker.Docker>): Promise<A> =>
	Effect.runPromise(Effect.provide(eff, DockerLayer));

const inspect = (name: string) =>
	run(
		Effect.flatMap(Docker.Docker, (docker) => docker.container.inspect(name, undefined)),
	);

const networkInspect = (name: string) =>
	run(Effect.flatMap(Docker.Docker, (docker) => docker.network.inspect(name, undefined)));

const volumeInspect = (name: string) =>
	run(Effect.flatMap(Docker.Docker, (docker) => docker.volume.inspect(name, undefined)));

const listManaged = () =>
	run(
		Effect.flatMap(Docker.Docker, (docker) =>
			docker.run([
				"ps",
				"-a",
				"--filter",
				"label=estebarr.managed=true",
				"--format",
				"{{.Names}}",
			]),
		),
	).then((out) =>
		out.stdout
			.split("\n")
			.map((line) => line.trim())
			.filter(Boolean),
	);

/** `.env` as the deploy reads it — for the few expectations that must match it. */
const envFile: Promise<Record<string, string>> = readFile(".env", "utf8").then((text) => {
	const out: Record<string, string> = {};
	for (const line of text.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#")) continue;
		const eq = trimmed.indexOf("=");
		if (eq > 0) out[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
	}
	return out;
});

const SHARED = "estebarr_default";
const MONITORING = "estebarr_tracearr-network";

interface Expect {
	name: string;
	image: string;
	/** [external, internal] port pairs, tcp unless "…/udp". */
	ports?: Array<[string, string]>;
	/** Exact set of binds (host paths, volume names, :ro suffixes). */
	binds?: string[];
	/** Exact env entries. */
	env?: Record<string, string>;
	/** Env keys that must exist (secrets / .env-sourced — value unchecked). */
	envKeys?: string[];
	/** Env keys that must NOT exist (e.g. seerr's rootless contract). */
	envAbsent?: string[];
	network?: "shared" | "monitoring" | "bridge";
	aliases?: string[];
	/** Network-namespace donor: compose's network_mode "service:<name>". */
	donor?: string;
	/** [env key for uid, env key for gid] — the Docker `user` setting. */
	user?: [string, string];
	labels?: Record<string, string>;
	sysctls?: Record<string, string>;
	capAdd?: string[];
	init?: boolean;
	tmpfs?: string[];
	healthcheck?: boolean;
	entrypoint?: string;
	cmd?: string;
	shmSizeMB?: number;
	ulimits?: Array<{ name: string; soft: number; hard: number }>;
}

const SERVICES: Expect[] = [
	{
		name: "gluetun",
		image: "ghcr.io/qdm12/gluetun:v3",
		ports: [["8080", "8080"]],
		binds: [
			"/config/gluetun-config:/gluetun",
			"/config/tmp/gluetun:/tmp/gluetun",
			"/var/run/docker.sock:/var/run/docker.sock:ro",
		],
		env: {
			UPDATER_PERIOD: "24h",
			VPN_SERVICE_PROVIDER: "custom",
			VPN_TYPE: "wireguard",
			VPN_PORT_FORWARDING: "on",
			VPN_PORT_FORWARDING_PROVIDER: "protonvpn",
		},
		envKeys: [
			"VPN_ENDPOINT_IP",
			"VPN_ENDPOINT_PORT",
			"WIREGUARD_PUBLIC_KEY",
			"WIREGUARD_PRIVATE_KEY",
			"WIREGUARD_ADDRESSES",
			"TZ",
			"PUID",
			"PGID",
			"HTTP_CONTROL_SERVER_AUTH_DEFAULT_ROLE",
		],
		network: "shared",
		aliases: ["gluetun"],
		capAdd: ["NET_ADMIN"],
		labels: { "estebarr.network-migration": "2027-01-01" },
		healthcheck: true,
	},
	{
		name: "qbittorrent",
		image: "lscr.io/linuxserver/qbittorrent:latest",
		binds: [
			"/config/qbittorrent-config:/config",
			"/data/torrents:/data/torrents",
			"/data:/data",
		],
		env: { UMASK: "002", WEBUI_PORT: "8080" },
		envKeys: ["PUID", "PGID", "TZ"],
		donor: "gluetun",
		labels: { "estebarr.network-migration": "2027-01-01" },
	},
	{
		name: "gluetun-qbt-watchdog",
		image: "ghcr.io/brunoorsolon/gluetun-qbt-watchdog:latest",
		binds: [
			"/var/run/docker.sock:/var/run/docker.sock",
			"/config/gluetun-qbt-watchdog-state:/state",
		],
		env: {
			GLUETUN_CONTAINER_NAME: "gluetun",
			GLUETUN_API: "http://gluetun:8000",
			QBT_CONTAINER_NAME: "qbittorrent",
			QBT_AUTH_MODE: "password",
			CHECK_INTERVAL: "60",
			HEARTBEAT_CYCLE_FREQUENCY: "10",
			MAX_RESTART_WAIT: "120",
		},
		envKeys: ["GLUETUN_API_KEY", "QBT_API", "QBT_API_KEY", "QBT_USER", "QBT_PASS"],
		network: "shared",
		labels: { "estebarr.network-migration": "2027-01-01" },
	},
	{
		name: "sonarr",
		image: "lscr.io/linuxserver/sonarr:latest",
		ports: [["8989", "8989"]],
		binds: ["/config/sonarr-config:/config", "/data:/data"],
		env: { UMASK: "002" },
		envKeys: ["PUID", "PGID", "TZ"],
		network: "shared",
		aliases: ["sonarr"],
		sysctls: { "net.ipv6.conf.all.disable_ipv6": "1" },
		labels: { "estebarr.network-migration": "2027-01-01" },
	},
	{
		name: "radarr",
		image: "lscr.io/linuxserver/radarr:latest",
		ports: [["7878", "7878"]],
		binds: ["/config/radarr-config:/config", "/data:/data"],
		env: { UMASK: "002" },
		envKeys: ["PUID", "PGID", "TZ"],
		network: "shared",
		aliases: ["radarr"],
		sysctls: { "net.ipv6.conf.all.disable_ipv6": "1" },
		labels: { "estebarr.network-migration": "2027-01-01" },
	},
	{
		name: "prowlarr",
		image: "lscr.io/linuxserver/prowlarr:latest",
		ports: [["9696", "9696"]],
		binds: ["/config/prowlarr-config:/config"],
		env: { UMASK: "002" },
		envKeys: ["PUID", "PGID", "TZ"],
		network: "shared",
		aliases: ["prowlarr"],
		sysctls: { "net.ipv6.conf.all.disable_ipv6": "1" },
		labels: { "estebarr.network-migration": "2027-01-01" },
	},
	{
		name: "tailscale-ersatztv",
		image: "tailscale/tailscale:latest",
		ports: [["8409", "8409"]],
		binds: [
			"/config/tailscale-ersatztv-config:/var/lib/tailscale",
			"/dev/net/tun:/dev/net/tun",
		],
		env: {
			TS_STATE_DIR: "/var/lib/tailscale",
			TS_AUTH_ONCE: "true",
			TS_HOSTNAME: "ersatztv",
		},
		envKeys: ["TS_AUTHKEY", "TZ"],
		network: "shared",
		capAdd: ["NET_ADMIN", "SYS_MODULE"],
		labels: { "estebarr.network-migration": "2027-01-01" },
	},
	{
		name: "ersatztv",
		image: "ersatztv/legacy:latest",
		binds: ["/config/ersatztv-config:/root/.local/share/ersatztv", "/data:/data:ro"],
		envKeys: ["PUID", "PGID", "TZ"],
		donor: "tailscale-ersatztv",
		tmpfs: ["/transcode"],
		labels: { "estebarr.network-migration": "2027-01-01" },
	},
	{
		name: "ersatztv-hdhr",
		image: "nginx:alpine",
		binds: ["/config/ersatztv-hdhr-config/nginx.conf:/etc/nginx/conf.d/default.conf:ro"],
		donor: "tailscale-ersatztv",
		labels: { "estebarr.network-migration": "2027-01-01" },
	},
	{
		name: "tailscale-audiobookshelf",
		image: "tailscale/tailscale:latest",
		ports: [["13378", "80"]],
		binds: [
			"/config/tailscale-audiobookshelf-config:/var/lib/tailscale",
			"/dev/net/tun:/dev/net/tun",
		],
		env: {
			TS_STATE_DIR: "/var/lib/tailscale",
			TS_AUTH_ONCE: "true",
			TS_HOSTNAME: "audiobookshelf",
		},
		envKeys: ["TS_AUTHKEY", "TZ"],
		network: "shared",
		capAdd: ["NET_ADMIN", "SYS_MODULE"],
		labels: { "estebarr.network-migration": "2027-01-01" },
	},
	{
		name: "audiobookshelf",
		image: "ghcr.io/advplyr/audiobookshelf:latest",
		binds: [
			"/data/audiobooks:/audiobooks",
			"/data/podcasts:/podcasts",
			"/config/audiobookshelf-config:/config",
			"/data/metadata:/metadata",
		],
		envKeys: ["PUID", "PGID", "TZ"],
		donor: "tailscale-audiobookshelf",
		labels: { "estebarr.network-migration": "2027-01-01" },
	},
	{
		name: "seerr",
		image: "ghcr.io/seerr-team/seerr:latest",
		ports: [["5055", "5055"]],
		binds: ["/config/seerr-config:/app/config"],
		// Rootless by design: no PUID/PGID/UMASK env — Docker's native user only.
		envAbsent: ["PUID", "PGID", "UMASK"],
		envKeys: ["TZ"],
		user: ["PUID_SEERR", "PGID"],
		network: "shared",
		aliases: ["seerr"],
		init: true,
		labels: { "estebarr.network-migration": "2027-01-01" },
	},
	{
		name: "bazarr",
		image: "lscr.io/linuxserver/bazarr:latest",
		ports: [["6767", "6767"]],
		binds: ["/config/bazarr-config:/config", "/data:/data"],
		envKeys: ["PUID", "PGID", "TZ"],
		network: "shared",
		aliases: ["bazarr"],
		labels: { "estebarr.network-migration": "2027-01-01" },
	},
	{
		name: "recyclarr",
		image: "ghcr.io/recyclarr/recyclarr:8",
		binds: ["/config/recyclarr-config:/config"],
		envKeys: ["PUID", "PGID", "TZ"],
		network: "shared",
		aliases: ["recyclarr"],
		entrypoint: "/bin/sh",
		cmd: "-c while true; do sleep 3600; done",
		labels: { "estebarr.network-migration": "2027-01-01" },
	},
	{
		name: "tdarr",
		image: "ghcr.io/haveagitgat/tdarr:latest",
		ports: [
			["8265", "8265"],
			["8266", "8266"],
			["8267", "8267"],
		],
		binds: [
			"/config/tdarr-server-config:/app/server",
			"/config/tdarr-server-config:/app/configs",
			"/config/tdarr-server-config/logs:/app/logs",
			"/data/media:/media",
			"/transcode_cache:/temp",
		],
		env: {
			UMASK_SET: "002",
			serverIP: "127.0.0.1",
			serverPort: "8266",
			webUIPort: "8265",
			internalNode: "true",
			inContainer: "true",
			nodeName: "MyInternalNode",
		},
		envKeys: ["PUID", "PGID", "TZ"],
		network: "bridge",
	},
	{
		name: "tdarr-node",
		image: "ghcr.io/haveagitgat/tdarr_node:latest",
		binds: [
			"/config/tdarr-client-config:/app/configs",
			"/config/tdarr-client-config/logs:/app/logs",
			"/data/media:/media",
			"/transcode_cache:/temp",
		],
		env: {
			UMASK_SET: "002",
			nodeName: "MainNode",
			serverIP: "0.0.0.0",
			serverPort: "8266",
			inContainer: "true",
		},
		envKeys: ["PUID", "PGID", "TZ"],
		donor: "tdarr",
	},
	{
		name: "estebarr-tracearr-db",
		image: "timescale/timescaledb-ha:pg18.4-ts2.29.1",
		binds: ["ezarr_tracearr_db:/home/postgres/pgdata/data"],
		env: { POSTGRES_USER: "tracearr", POSTGRES_DB: "tracearr" },
		envKeys: ["POSTGRES_PASSWORD"],
		network: "monitoring",
		aliases: ["tracearr-db"],
		cmd:
			"postgres -c timescaledb.license=timescale " +
			"-c timescaledb.max_tuples_decompressed_per_dml_transaction=100000 " +
			"-c max_locks_per_transaction=4096 " +
			"-c timescaledb.telemetry_level=off -c max_connections=150",
		shmSizeMB: 512,
		ulimits: [{ name: "nofile", soft: 65536, hard: 65536 }],
		healthcheck: true,
	},
	{
		name: "estebarr-tracearr-redis",
		image: "redis:8-alpine",
		binds: ["ezarr_tracearr_redis:/data"],
		network: "monitoring",
		aliases: ["tracearr-redis"],
		cmd: "redis-server --appendonly yes",
		healthcheck: true,
	},
	{
		name: "estebarr-tracearr",
		image: "ghcr.io/connorgallopo/tracearr:latest",
		ports: [["3000", "3000"]], // external from TRACEARR_PORT; checked in the test body
		binds: ["ezarr_tracearr_backups:/data/backup"],
		env: {
			NODE_ENV: "production",
			HOST: "0.0.0.0",
			REDIS_URL: "redis://tracearr-redis:6379",
		},
		envKeys: ["TZ", "DATABASE_URL", "JWT_SECRET", "COOKIE_SECRET"],
		network: "monitoring",
		aliases: ["tracearr"],
		labels: {
			"estebarr.healthy-gate.db": "",
			"estebarr.healthy-gate.redis": "",
		},
		healthcheck: true,
	},
];

// ─── helpers ────────────────────────────────────────────────────────────────

const envMap = (info: Docker.Docker.Container): Record<string, string> => {
	const out: Record<string, string> = {};
	for (const entry of info.Config.Env ?? []) {
		const eq = entry.indexOf("=");
		out[entry.slice(0, eq)] = entry.slice(eq + 1);
	}
	return out;
};

const portPairs = (info: Docker.Docker.Container): string[] => {
	const out: string[] = [];
	for (const [containerPort, bindings] of Object.entries(
		info.HostConfig.PortBindings ?? {},
	)) {
		for (const binding of bindings ?? []) {
			out.push(`${containerPort}->${binding.HostPort}`);
		}
	}
	return out.sort();
};

const sorted = (values: string[]) => [...values].sort();

const networkName = (network: Expect["network"]): string => {
	switch (network) {
		case "shared":
			return SHARED;
		case "monitoring":
			return MONITORING;
		default:
			return "bridge";
	}
};

// ─── the stack-wide contract ────────────────────────────────────────────────

describe("estebarr stack contract", () => {
	it("runs exactly the managed containers the table expects (no orphans, no misses)", async () => {
		const managed = sorted(await listManaged());
		expect(managed).toEqual(sorted(SERVICES.map((s) => s.name)));
	});

	it("has both bridge networks", async () => {
		for (const name of [SHARED, MONITORING]) {
			const network = await networkInspect(name);
			expect(network.Driver).toBe("bridge");
		}
	});

	it("has the three tracearr volumes (adopted, retained)", async () => {
		for (const name of [
			"ezarr_tracearr_backups",
			"ezarr_tracearr_db",
			"ezarr_tracearr_redis",
		]) {
			await expect(volumeInspect(name)).resolves.toBeTruthy();
		}
	});

	for (const expect_ of SERVICES) {
		it(`${expect_.name} matches the contract`, async () => {
			const info = await inspect(expect_.name);
			const env = envMap(info);
			const dotEnv = await envFile;

			// Image and restart policy.
			expect(info.Config.Image).toBe(expect_.image);
			expect(info.HostConfig.RestartPolicy.Name).toBe("unless-stopped");

			// Ports (tracearr's external port comes from TRACEARR_PORT).
			if (expect_.ports) {
				const ports = portPairs(info);
				for (const [external, internal] of expect_.ports) {
					const resolved =
						expect_.name === "estebarr-tracearr"
							? `${internal}/tcp->${dotEnv.TRACEARR_PORT ?? "3000"}`
							: `${internal}/tcp->${external}`;
					expect(ports, `${expect_.name} port ${resolved}`).toContain(resolved);
				}
			}

			// Binds: exact set.
			if (expect_.binds) {
				expect(sorted(info.HostConfig.Binds ?? [])).toEqual(sorted(expect_.binds));
			}

			// Environment.
			for (const [key, value] of Object.entries(expect_.env ?? {})) {
				expect(env[key], `${expect_.name} env ${key}`).toBe(value);
			}
			for (const key of expect_.envKeys ?? []) {
				expect(key in env, `${expect_.name} env must define ${key}`).toBe(true);
			}
			for (const key of expect_.envAbsent ?? []) {
				expect(key in env, `${expect_.name} env must NOT define ${key}`).toBe(false);
			}

			// Networking: namespace donor, or named network with aliases.
			if (expect_.donor) {
				const donor = await inspect(expect_.donor);
				expect(info.HostConfig.NetworkMode).toBe(`container:${donor.Id}`);
			} else if (expect_.network) {
				const physical = networkName(expect_.network);
				expect(info.HostConfig.NetworkMode).toBe(physical);
				const attachment = info.NetworkSettings.Networks?.[physical];
				expect(attachment, `${expect_.name} attached to ${physical}`).toBeTruthy();
				for (const alias of expect_.aliases ?? []) {
					expect(attachment?.Aliases ?? []).toContain(alias);
				}
			}

			// Docker user (seerr's rootless contract).
			if (expect_.user) {
				const [uidKey, gidKey] = expect_.user;
				expect(info.Config.User).toBe(`${dotEnv[uidKey]}:${dotEnv[gidKey]}`);
			}

			// Labels: managed marker plus per-service extras (value-checked only
			// where deterministic; healthy-gate labels carry container ids).
			expect(info.Config.Labels?.["estebarr.managed"]).toBe("true");
			for (const [key, value] of Object.entries(expect_.labels ?? {})) {
				if (value === "") {
					expect(
						key in (info.Config.Labels ?? {}),
						`${expect_.name} label ${key}`,
					).toBe(true);
				} else {
					expect(info.Config.Labels?.[key]).toBe(value);
				}
			}

			// Remaining creation-time specifics.
			for (const [key, value] of Object.entries(expect_.sysctls ?? {})) {
				expect(info.HostConfig.Sysctls?.[key]).toBe(value);
			}
			for (const cap of expect_.capAdd ?? []) {
				// Docker reports capabilities with the CAP_ prefix; the stack
				// declares the short form.
				const caps = (info.HostConfig.CapAdd ?? []).map((c) =>
					c.replace(/^CAP_/, ""),
				);
				expect(caps, `${expect_.name} cap ${cap}`).toContain(cap);
			}
			if (expect_.init !== undefined) expect(info.HostConfig.Init).toBe(expect_.init);
			if (expect_.tmpfs) {
				expect(sorted(Object.keys(info.HostConfig.Tmpfs ?? {}))).toEqual(
					sorted(expect_.tmpfs),
				);
			}
			if (expect_.healthcheck) {
				expect(
					info.Config.Healthcheck && info.Config.Healthcheck.Test?.[0] !== "NONE",
					`${expect_.name} has a healthcheck`,
				).toBe(true);
			}
			if (expect_.entrypoint) {
				expect((info.Config.Entrypoint ?? []).join(" ")).toBe(expect_.entrypoint);
			}
			if (expect_.cmd) {
				expect((info.Config.Cmd ?? []).join(" ")).toBe(expect_.cmd);
			}
			if (expect_.shmSizeMB) {
				expect(info.HostConfig.ShmSize).toBe(expect_.shmSizeMB * 1024 * 1024);
			}
			for (const ulimit of expect_.ulimits ?? []) {
				const found = (info.HostConfig.Ulimits ?? []).find(
					(u) => u.Name === ulimit.name,
				);
				expect(found, `${expect_.name} ulimit ${ulimit.name}`).toMatchObject({
					Name: ulimit.name,
					Soft: ulimit.soft,
					Hard: ulimit.hard,
				});
			}
		});
	}
});
