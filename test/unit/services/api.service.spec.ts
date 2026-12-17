import { ServiceBroker } from "moleculer";
import ApiService, { API_WHITELIST } from "../../../services/api.service";
import { corsOrigins } from "../../../utils/cors.utils";

describe("api gateway exposure", () => {
	it("whitelists explicit actions only, never a wildcard", () => {
		const broker = new ServiceBroker({ logger: false });
		const api: any = broker.createService(ApiService);
		const route = api.settings.routes.find((r: any) => r.path === "/api");
		expect(route.whitelist).toEqual(API_WHITELIST);
		expect(API_WHITELIST.some(a => a.includes("*"))).toBe(false);
		for (const r of api.settings.routes) expect(r.cors.origin).not.toBe("*");
	});

	it("takes CORS origins from the env list and drops wildcards", () => {
		expect(corsOrigins(undefined)).toEqual([]);
		expect(corsOrigins("http://ui:3000, *, ,https://b.example")).toEqual(["http://ui:3000", "https://b.example"]);
	});
});
