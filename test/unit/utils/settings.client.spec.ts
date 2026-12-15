import { createCfg, ENV_MAP, TYPE_MAP } from "../../../utils/settings.client";
import SettingsMixin from "../../../mixins/settings.mixin";

const KEY = "sources.comicvine.apiKey";

describe("cfg helper", () => {
	afterEach(() => jest.useRealTimers());

	it("maps registry keys to env names", () => {
		expect(ENV_MAP).toEqual({
			"sources.comicvine.apiKey": "COMICVINE_API_KEY",
			"sources.metron.username": "METRON_USERNAME",
			"sources.metron.password": "METRON_PASSWORD",
			"sources.gcd.databasePath": "GCD_DATABASE_PATH",
			"sources.gcd.cacheSize": "GCD_CACHE_SIZE",
			"network.tor.enabled": "USE_TOR",
			"network.tor.proxy": "TOR_SOCKS_PROXY",
		});
	});

	it("caches: second get makes one settings.get call", async () => {
		const call = jest.fn().mockResolvedValue({ [KEY]: "db" });
		const cfg = createCfg({ call } as any, { env: {} });
		expect(await cfg.get(KEY)).toBe("db");
		expect(await cfg.get(KEY)).toBe("db");
		expect(call).toHaveBeenCalledTimes(1);
		expect(call).toHaveBeenCalledWith("settings.get", { keys: [KEY], withSources: true }, expect.anything());
	});

	it("invalidate forces a new call", async () => {
		const call = jest.fn().mockResolvedValue({ k: "v" });
		const cfg = createCfg({ call } as any, { env: {} });
		await cfg.get("k");
		cfg.invalidate(["k"]);
		await cfg.get("k");
		expect(call).toHaveBeenCalledTimes(2);
	});

	it("invalidating a leaves cached b", async () => {
		const call = jest.fn().mockImplementation(async (_a, p) => ({ [p.keys[0]]: "v" + p.keys[0] }));
		const cfg = createCfg({ call } as any, { env: {} });
		await cfg.get("a");
		await cfg.get("b");
		cfg.invalidate(["a"]);
		await cfg.get("b");
		expect(call).toHaveBeenCalledTimes(2);
		await cfg.get("a");
		expect(call).toHaveBeenCalledTimes(3);
	});

	it("rejected call falls back to env and is not cached", async () => {
		const call = jest
			.fn()
			.mockRejectedValueOnce(new Error("down"))
			.mockResolvedValueOnce({ [KEY]: "db" });
		const cfg = createCfg({ call } as any, { env: { COMICVINE_API_KEY: "envkey" } });
		expect(await cfg.get(KEY)).toBe("envkey");
		expect(await cfg.get(KEY)).toBe("db");
		expect(call).toHaveBeenCalledTimes(2);
	});

	it("never-resolving call falls back within timeoutMs", async () => {
		jest.useFakeTimers();
		const call = jest.fn().mockReturnValue(new Promise(() => {}));
		const cfg = createCfg({ call } as any, { env: { COMICVINE_API_KEY: "envkey" }, timeoutMs: 1500 });
		const p = cfg.get(KEY);
		await jest.advanceTimersByTimeAsync(1500);
		expect(await p).toBe("envkey");
		await jest.advanceTimersByTimeAsync(0);
		cfg.get(KEY);
		expect(call).toHaveBeenCalledTimes(2);
	});

	it("no DB value and no env -> undefined", async () => {
		const call = jest.fn().mockResolvedValue({});
		const cfg = createCfg({ call } as any, { env: {} });
		expect(await cfg.get(KEY)).toBeUndefined();
		const failing = createCfg({ call: jest.fn().mockRejectedValue(new Error("x")) } as any, { env: {} });
		expect(await failing.get(KEY)).toBeUndefined();
		expect(await failing.get("unmapped.key")).toBeUndefined();
	});

	it("fallback coerces env to the registry type", async () => {
		const down = () => ({ call: jest.fn().mockRejectedValue(new Error("down")) } as any);
		const mk = (env: any) => createCfg(down(), { env });
		expect(await mk({ GCD_CACHE_SIZE: "10000" }).get("sources.gcd.cacheSize")).toBe(10000);
		expect(await mk({ GCD_CACHE_SIZE: "abc" }).get("sources.gcd.cacheSize")).toBeUndefined();
		expect(await mk({ USE_TOR: "false" }).get("network.tor.enabled")).toBe(false);
		expect(await mk({ USE_TOR: "0" }).get("network.tor.enabled")).toBe(false);
		expect(await mk({ USE_TOR: "" }).get("network.tor.enabled")).toBeUndefined();
		expect(await mk({ USE_TOR: "1" }).get("network.tor.enabled")).toBe(true);
		expect(await mk({ USE_TOR: "true" }).get("network.tor.enabled")).toBe(true);
		expect(await mk({ TOR_SOCKS_PROXY: "p:1" }).get("network.tor.proxy")).toBe("p:1");
	});

	it("caches an authoritative core answer even when unset", async () => {
		const call = jest.fn().mockResolvedValue({});
		const cfg = createCfg({ call } as any, { env: { USE_TOR: "true" } });
		expect(await cfg.get("network.tor.enabled")).toBe(true);
		expect(await cfg.get("network.tor.enabled")).toBe(true);
		expect(call).toHaveBeenCalledTimes(1);
	});

	it("dedupes concurrent in-flight gets", async () => {
		const call = jest.fn().mockResolvedValue({ k: "v" });
		const cfg = createCfg({ call } as any, { env: {} });
		const r = await Promise.all([cfg.get("k"), cfg.get("k"), cfg.get("k")]);
		expect(r).toEqual(["v", "v", "v"]);
		expect(call).toHaveBeenCalledTimes(1);
	});

	it("invalidate during an in-flight fetch does not cache the stale result", async () => {
		let resolve!: (v: any) => void;
		const call = jest
			.fn()
			.mockReturnValueOnce(new Promise((r) => (resolve = r)))
			.mockResolvedValueOnce({ k: "new" });
		const cfg = createCfg({ call } as any, { env: {} });
		const p = cfg.get("k");
		cfg.invalidate(["k"]);
		resolve({ k: "old" });
		await p;
		expect(await cfg.get("k")).toBe("new");
		expect(call).toHaveBeenCalledTimes(2);
	});

	it("warns at most once per key per 60s and never logs values", async () => {
		const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
		const cfg = createCfg({ call: jest.fn().mockRejectedValue(new Error("down")) } as any, {
			env: { COMICVINE_API_KEY: "SECRET" },
		});
		await cfg.get(KEY);
		await cfg.get(KEY);
		expect(warn).toHaveBeenCalledTimes(1);
		expect(JSON.stringify(warn.mock.calls)).not.toContain("SECRET");
		warn.mockRestore();
	});

	it("mixin tolerates an event without keys", () => {
		const self: any = { cfg: { invalidate: jest.fn() } };
		(SettingsMixin as any).events["settings.changed"].call(self, { params: {} });
		expect(self.cfg.invalidate).toHaveBeenCalledWith([]);
	});

	it("mixin created sets cfg; settings.changed invalidates exactly the event keys", () => {
		const self: any = { broker: { call: jest.fn() } };
		(SettingsMixin as any).created.call(self);
		expect(typeof self.cfg.get).toBe("function");
		self.cfg = { invalidate: jest.fn() };
		(SettingsMixin as any).events["settings.changed"].call(self, { params: { keys: ["a", "b"], version: 3 } });
		expect(self.cfg.invalidate).toHaveBeenCalledWith(["a", "b"]);
	});
	describe("precedence: db > env (this process) > core env > default", () => {
		const TOR = "network.tor.enabled";
		const SIZE = "sources.gcd.cacheSize";
		const core = (key: string, value: unknown, source: string) =>
			jest.fn().mockResolvedValue({ [key]: value, $sources: { [key]: source } });

		it("db wins over this process's env", async () => {
			const cfg = createCfg({ call: core(TOR, false, "db") } as any, { env: { USE_TOR: "true" } });
			expect(await cfg.get(TOR)).toBe(false);
		});

		it("core env is used when this process has no env", async () => {
			const cfg = createCfg({ call: core(SIZE, 42, "env") } as any, { env: {} });
			expect(await cfg.get(SIZE)).toBe(42);
		});

		it("this process's env beats core's env", async () => {
			const cfg = createCfg({ call: core(SIZE, 42, "env") } as any, { env: { GCD_CACHE_SIZE: "7" } });
			expect(await cfg.get(SIZE)).toBe(7);
		});

		it("this process's env beats core's registry default (env-only deploy, USE_TOR=true)", async () => {
			const cfg = createCfg({ call: core(TOR, false, "default") } as any, { env: { USE_TOR: "true" } });
			expect(await cfg.get(TOR)).toBe(true);
			const size = createCfg({ call: core(SIZE, 10000, "default") } as any, { env: { GCD_CACHE_SIZE: "500" } });
			expect(await size.get(SIZE)).toBe(500);
		});

		it("no db and no env anywhere -> core default", async () => {
			const cfg = createCfg({ call: core(SIZE, 10000, "default") } as any, { env: {} });
			expect(await cfg.get(SIZE)).toBe(10000);
		});

		it("an unparseable local env falls through to core's value", async () => {
			const cfg = createCfg({ call: core(SIZE, 10000, "default") } as any, { env: { GCD_CACHE_SIZE: "abc" } });
			expect(await cfg.get(SIZE)).toBe(10000);
		});

		it("an older core without $sources keeps the previous behaviour", async () => {
			const cfg = createCfg({ call: jest.fn().mockResolvedValue({ [TOR]: false }) } as any, { env: { USE_TOR: "true" } });
			expect(await cfg.get(TOR)).toBe(false);
		});

		it("the resolved answer is cached and invalidation still refetches", async () => {
			const call = core(TOR, false, "default");
			const cfg = createCfg({ call } as any, { env: { USE_TOR: "true" } });
			expect(await cfg.get(TOR)).toBe(true);
			expect(await cfg.get(TOR)).toBe(true);
			expect(call).toHaveBeenCalledTimes(1);
			cfg.invalidate([TOR]);
			call.mockResolvedValueOnce({ [TOR]: false, $sources: { [TOR]: "db" } });
			expect(await cfg.get(TOR)).toBe(false);
			expect(call).toHaveBeenCalledTimes(2);
		});

		it("metron cacheTtl is typed as a number", async () => {
			const cfg = createCfg({ call: core("sources.metron.cacheTtl", 60000, "db") } as any, { env: {} });
			expect(await cfg.get("sources.metron.cacheTtl")).toBe(60000);
			expect(TYPE_MAP["sources.metron.cacheTtl"]).toBe("number");
		});
	});

	describe("empty/odd env values mirror core parseEnv", () => {
		const down = () => ({ call: jest.fn().mockRejectedValue(new Error("down")) } as any);
		const mk = (env: any) => createCfg(down(), { env });
		it("empty or whitespace-only is unset for every type", async () => {
			for (const v of ["", "  ", "\t"]) {
				expect(await mk({ COMICVINE_API_KEY: v }).get(KEY)).toBeUndefined();
				expect(await mk({ GCD_CACHE_SIZE: v }).get("sources.gcd.cacheSize")).toBeUndefined();
				expect(await mk({ USE_TOR: v }).get("network.tor.enabled")).toBeUndefined();
			}
		});
		it("empty local env does not override core's value", async () => {
			const call = jest.fn().mockResolvedValue({ [KEY]: "corekey", $sources: { [KEY]: "env" } });
			const cfg = createCfg({ call } as any, { env: { COMICVINE_API_KEY: "" } });
			expect(await cfg.get(KEY)).toBe("corekey");
			const call2 = jest.fn().mockResolvedValue({ "network.tor.enabled": true, $sources: { "network.tor.enabled": "env" } });
			const cfg2 = createCfg({ call: call2 } as any, { env: { USE_TOR: "" } });
			expect(await cfg2.get("network.tor.enabled")).toBe(true);
		});
		it("booleans parse like core: trim, case-insensitive, unparseable is unset", async () => {
			expect(await mk({ USE_TOR: " TRUE " }).get("network.tor.enabled")).toBe(true);
			expect(await mk({ USE_TOR: "False" }).get("network.tor.enabled")).toBe(false);
			expect(await mk({ USE_TOR: "yes" }).get("network.tor.enabled")).toBeUndefined();
		});
		it("numbers: non-finite is unset", async () => {
			expect(await mk({ GCD_CACHE_SIZE: "Infinity" }).get("sources.gcd.cacheSize")).toBeUndefined();
			expect(await mk({ GCD_CACHE_SIZE: " 5 " }).get("sources.gcd.cacheSize")).toBe(5);
		});
	});
});
