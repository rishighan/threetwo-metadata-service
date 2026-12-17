"use strict";

import fs from "fs";
import path from "path";
import { Errors, ServiceBroker } from "moleculer";
import SearchService from "../../../services/search.service";
import { API_WHITELIST } from "../../../services/api.service";

const cvSearch = JSON.parse(fs.readFileSync(path.join(__dirname, "../../fixtures/comicvine-search.json"), "utf8"));

describe("search.query", () => {
	const broker = new ServiceBroker({ logger: false });
	const service: any = broker.createService(SearchService);
	const cvSearchAction = jest.fn();
	const metronSearch = jest.fn();
	const gcdSearch = jest.fn();
	broker.createService({ name: "comicvine", actions: { search: (ctx: any) => cvSearchAction(ctx.params) } });
	broker.createService({ name: "metron", version: 1, actions: { searchSeries: (ctx: any) => metronSearch(ctx.params) } });
	let gcdCallTimeout: number;
	broker.createService({
		name: "gcd", version: 1,
		actions: { searchSeries: (ctx: any) => { gcdCallTimeout = ctx.options.timeout; return gcdSearch(ctx.params); } },
	});
	const cfgGet = jest.fn();

	beforeAll(async () => {
		await broker.start();
		service.cfg = { get: cfgGet, invalidate: jest.fn() };
		service.settings.sourceTimeoutMs = 50;
	});
	afterAll(() => broker.stop());
	beforeEach(() => {
		jest.resetAllMocks();
		cfgGet.mockResolvedValue("KEY");
		cvSearchAction.mockResolvedValue(cvSearch);
		metronSearch.mockResolvedValue({ count: 0, results: [] });
		gcdSearch.mockResolvedValue({ count: 0, results: [] });
	});

	it("is not on the public /api whitelist", () => {
		expect(API_WHITELIST.some((a: string) => a.startsWith("search."))).toBe(false);
		expect(service.schema.actions.query.rest).toBeUndefined();
	});

	it("calls comicvine.search through the broker and returns ranked, normalised hits", async () => {
		const res: any = await broker.call("search.query", { q: "Batman #12", sources: ["comicvine"] });
		expect(cvSearchAction).toHaveBeenCalledWith(expect.objectContaining({ query: "Batman #12", resources: "issue,volume", limit: 20, page: 1 }));
		expect(res.status).toEqual({ comicvine: "ok" });
		expect(res.hits.map((h: any) => h.ids.comicvine)).toEqual([359434, 42721, 403215]);
	});

	it("searches Metron and GCD by the parsed series title, passing page N to every source", async () => {
		await broker.call("search.query", { q: "Batman #12", kind: "series", limit: 10, page: 3 });
		expect(metronSearch).toHaveBeenCalledWith({ name: "Batman", page: 3 });
		expect(gcdSearch).toHaveBeenCalledWith({ name: "Batman", page: 3, limit: 10 });
		expect(cvSearchAction).toHaveBeenCalledWith(expect.objectContaining({ resources: "volume", limit: 10, page: 3 }));
	});

	it("keeps every hit of a Metron page, even past limit", async () => {
		const series = (id: number) => ({ id, name: `Batman ${id}`, year_began: 2000, publisher: { id: 1, name: "DC" }, resource_url: `m${id}` });
		metronSearch.mockResolvedValue({ count: 3, results: [series(1), series(2), series(3)] });
		const res: any = await broker.call("search.query", { q: "Batman", kind: "series", limit: 1, sources: ["metron"] });
		expect(res.hits).toHaveLength(3);
	});

	it("filters by kind and leaves series-only sources out of issue/trade searches", async () => {
		const res: any = await broker.call("search.query", { q: "Batman", kind: "trade" });
		expect(res.hits.map((h: any) => h.ids.comicvine)).toEqual([403215]);
		expect(metronSearch).not.toHaveBeenCalled();
		expect(res.status).toEqual({ comicvine: "ok" });
	});

	it("passes the source timeout to the broker call", async () => {
		await broker.call("search.query", { q: "Batman", sources: ["gcd"] });
		expect(gcdCallTimeout).toBe(50);
	});

	it("keeps the other hits when one source rejects and one times out", async () => {
		metronSearch.mockRejectedValue(new Error("boom"));
		gcdSearch.mockReturnValue(new Promise(() => undefined));
		const res: any = await broker.call("search.query", { q: "Batman" });
		expect(res.status).toEqual({ comicvine: "ok", metron: "error", gcd: "timeout" });
		expect(res.hits).toHaveLength(3);
	});

	it("reports unconfigured sources without calling them", async () => {
		cfgGet.mockResolvedValue(undefined);
		gcdSearch.mockRejectedValue(new Errors.MoleculerError("no db", 503, "GCD_NOT_CONFIGURED"));
		const res: any = await broker.call("search.query", { q: "Batman", sources: ["comicvine", "gcd"] });
		expect(cvSearchAction).not.toHaveBeenCalled();
		expect(res).toEqual({ hits: [], status: { comicvine: "unconfigured", gcd: "unconfigured" } });
	});

	it("treats a ComicVine error body as an error", async () => {
		cvSearchAction.mockResolvedValue({ status_code: 107, error: "Rate limit", results: [] });
		const res: any = await broker.call("search.query", { q: "Batman", sources: ["comicvine"] });
		expect(res.status).toEqual({ comicvine: "error" });
	});

	describe("params validation", () => {
		it.each([
			[{}],
			[{ q: "" }],
			[{ q: "x".repeat(201) }],
			[{ q: "x", kind: "volume" }],
			[{ q: "x", sources: ["locg"] }],
			[{ q: "x", sources: [] }],
			[{ q: "x", limit: 51 }],
			[{ q: "x", limit: 0 }],
			[{ q: "x", page: 0 }],
			[{ q: "x", page: 51 }],
			[{ q: "x", page: 1.5 }],
		])("rejects %j", async (params) => {
			await expect(broker.call("search.query", params)).rejects.toBeInstanceOf(Errors.ValidationError);
		});

		it("accepts a 200-char query and string numbers", async () => {
			await expect(broker.call("search.query", { q: "x".repeat(200), limit: "5", page: "2", sources: ["gcd"] })).resolves.toBeDefined();
		});
	});
});
