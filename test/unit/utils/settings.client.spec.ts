import { createCfg, ENV_MAP } from "../../../utils/settings.client";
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
		expect(call).toHaveBeenCalledWith("settings.get", { keys: [KEY] }, expect.anything());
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
		expect(await mk({ USE_TOR: "" }).get("network.tor.enabled")).toBe(false);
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
});
