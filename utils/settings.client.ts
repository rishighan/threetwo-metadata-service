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

	const fromEnv = (key: string): unknown => {
		const name = ENV_MAP[key];
		return name ? env[name] : undefined;
	};

	return {
		async get<T = string>(key: string): Promise<T | undefined> {
			if (cache.has(key)) return cache.get(key) as T | undefined;
			let timer: ReturnType<typeof setTimeout> | undefined;
			try {
				const timeout = new Promise<never>((_, reject) => {
					timer = setTimeout(() => reject(new Error("settings.get timeout")), timeoutMs);
				});
				const res = (await Promise.race([
					broker.call("settings.get", { keys: [key] }, { timeout: timeoutMs }),
					timeout,
				])) as Record<string, unknown> | undefined;
				const value = res?.[key] ?? fromEnv(key);
				if (res?.[key] !== undefined) cache.set(key, res[key]);
				return value as T | undefined;
			} catch {
				// Never log the value; key name only. Fallback is not cached so the next get retries.
				console.warn(`settings.get unavailable for "${key}", using env fallback`);
				return fromEnv(key) as T | undefined;
			} finally {
				if (timer) clearTimeout(timer);
			}
		},
		invalidate(keys: string[]): void {
			for (const k of keys) cache.delete(k);
		},
	};
}
