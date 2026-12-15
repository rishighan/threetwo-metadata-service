import type { ServiceBroker } from "moleculer";

/** Keep in step with the `env` fields of core-service's settings registry. */
export const ENV_MAP: Record<string, string> = {
	"sources.comicvine.apiKey": "COMICVINE_API_KEY",
	"sources.metron.username": "METRON_USERNAME",
	"sources.metron.password": "METRON_PASSWORD",
	"sources.gcd.databasePath": "GCD_DATABASE_PATH",
	"sources.gcd.cacheSize": "GCD_CACHE_SIZE",
	"network.tor.enabled": "USE_TOR",
	"network.tor.proxy": "TOR_SOCKS_PROXY",
};

/** Value types per key; keep in step with core's registry types. Unlisted keys are strings. */
export const TYPE_MAP: Record<string, "string" | "number" | "boolean"> = {
	"sources.gcd.cacheSize": "number",
	"sources.metron.cacheTtl": "number",
	"network.tor.enabled": "boolean",
};

/** Mirrors core's parseEnv: empty/whitespace-only is unset; unparseable numbers/booleans are unset. */
function coerce(key: string, raw: string | undefined): unknown {
	if (raw === undefined || raw.trim() === "") return undefined;
	switch (TYPE_MAP[key]) {
		case "number": {
			const n = Number(raw);
			return Number.isFinite(n) ? n : undefined;
		}
		case "boolean": {
			const v = raw.trim().toLowerCase();
			if (v === "true" || v === "1") return true;
			if (v === "false" || v === "0") return false;
			return undefined;
		}
		default:
			return raw;
	}
}

const WARN_INTERVAL_MS = 60_000;

export interface Cfg {
	get<T = string>(key: string): Promise<T | undefined>;
	invalidate(keys: string[]): void;
}

export function createCfg(
	broker: { call: ServiceBroker["call"] },
	opts: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {}
): Cfg {
	const timeoutMs = opts.timeoutMs ?? 1500;
	const env = opts.env ?? process.env;
	const cache = new Map<string, unknown>();
	const inflight = new Map<string, Promise<unknown>>();
	const gen = new Map<string, number>();
	const lastWarn = new Map<string, number>();

	const fromEnv = (key: string): unknown => {
		const name = ENV_MAP[key];
		return name ? coerce(key, env[name]) : undefined;
	};

	/**
	 * Precedence: db > env > default, with env read in THIS process (the reader).
	 * Core's env/default only apply when this process has no env value.
	 * An older core without `$sources` keeps the previous behaviour.
	 */
	const pick = (
		key: string,
		res: (Record<string, unknown> & { $sources?: Record<string, string> }) | undefined
	): unknown => {
		const source = res?.$sources?.[key];
		if (source === undefined) return res?.[key] ?? fromEnv(key);
		if (source === "db") return res?.[key];
		const local = fromEnv(key);
		return local !== undefined ? local : res?.[key];
	};

	const fetchKey = async (key: string): Promise<unknown> => {
		const startGen = gen.get(key) ?? 0;
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			const timeout = new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error("settings.get timeout")), timeoutMs);
			});
			const res = (await Promise.race([
				broker.call("settings.get", { keys: [key], withSources: true }, { timeout: timeoutMs }),
				timeout,
			])) as (Record<string, unknown> & { $sources?: Record<string, string> }) | undefined;
			const value = pick(key, res);
			if ((gen.get(key) ?? 0) === startGen) cache.set(key, value);
			return value;
		} catch {
			// Key name only, never the value. Fallback is not cached so the next get retries.
			const now = Date.now();
			if (now - (lastWarn.get(key) ?? -Infinity) >= WARN_INTERVAL_MS) {
				lastWarn.set(key, now);
				console.warn(`settings.get unavailable for "${key}", using env fallback`);
			}
			return fromEnv(key);
		} finally {
			if (timer) clearTimeout(timer);
		}
	};

	return {
		async get<T = string>(key: string): Promise<T | undefined> {
			if (cache.has(key)) return cache.get(key) as T | undefined;
			let p = inflight.get(key);
			if (!p) {
				p = fetchKey(key).finally(() => {
					if (inflight.get(key) === p) inflight.delete(key);
				});
				inflight.set(key, p);
			}
			return (await p) as T | undefined;
		},
		invalidate(keys: string[]): void {
			for (const k of keys) {
				cache.delete(k);
				inflight.delete(k);
				gen.set(k, (gen.get(k) ?? 0) + 1);
			}
		},
	};
}
