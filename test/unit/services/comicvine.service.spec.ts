"use strict";

import { ServiceBroker } from "moleculer";
import ComicVineService from "../../../services/comicvine.service";

jest.mock("axios");
import axios from "axios";
import * as scraping from "../../../utils/scraping.utils";
jest.mock("../../../utils/scraping.utils", () => ({ getWeeklyPullList: jest.fn().mockResolvedValue([]) }));
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe("Test 'comicvine' service settings integration", () => {
	const broker = new ServiceBroker({ logger: false });
	const service: any = broker.createService(ComicVineService);
	const getMock = jest.fn();

	beforeAll(async () => {
		await broker.start();
		service.cfg = { get: getMock, invalidate: jest.fn() };
	});
	afterAll(() => broker.stop());
	beforeEach(() => {
		jest.clearAllMocks();
		mockedAxios.request.mockResolvedValue({ data: { results: [] } } as any);
	});

	it("keeps testConnection off the public gateway", () => {
		const a = service.schema.actions.testConnection;
		expect(a.visibility).toBe("public");
		expect(a.rest).toBeUndefined();
	});

	it("uses the key from cfg and picks up a changed key on the next request", async () => {
		getMock.mockResolvedValue("KEY1");
		await broker.call("comicvine.search", { query: "x" });
		expect((mockedAxios.request.mock.calls[0][0] as any).url).toContain("api_key=KEY1");
		expect(getMock).toHaveBeenCalledWith("sources.comicvine.apiKey");

		getMock.mockResolvedValue("KEY2");
		await broker.call("comicvine.search", { query: "x" });
		expect((mockedAxios.request.mock.calls[1][0] as any).url).toContain("api_key=KEY2");
	});

	describe("comicvine.testConnection", () => {
		it("maps status_code 1 to ok", async () => {
			getMock.mockResolvedValue("KEY1");
			mockedAxios.get.mockResolvedValue({ data: { status_code: 1, error: "OK" } } as any);
			const res: any = await broker.call("comicvine.testConnection", {});
			expect(res.ok).toBe(true);
			const url = mockedAxios.get.mock.calls[0][0] as string;
			expect(url).toContain("types/?api_key=KEY1&format=json&limit=1");
		});

		it("maps an error response to ok:false with the CV error, never echoing the key", async () => {
			getMock.mockResolvedValue("KEY1");
			mockedAxios.get.mockResolvedValue({
				data: { status_code: 100, error: "Invalid API Key" },
			} as any);
			const res: any = await broker.call("comicvine.testConnection", {});
			expect(res).toEqual({ ok: false, message: "Invalid API Key" });
		});

		it("uses the apiKey param instead of cfg", async () => {
			getMock.mockResolvedValue("SAVED");
			mockedAxios.get.mockResolvedValue({ data: { status_code: 1 } } as any);
			await broker.call("comicvine.testConnection", { apiKey: "TRIAL" });
			const url = mockedAxios.get.mock.calls[0][0] as string;
			expect(url).toContain("api_key=TRIAL");
			expect(url).not.toContain("SAVED");
		});

		it("returns no API key when none is configured", async () => {
			getMock.mockResolvedValue(undefined);
			const res: any = await broker.call("comicvine.testConnection", {});
			expect(res).toEqual({ ok: false, message: "no API key" });
			expect(mockedAxios.get).not.toHaveBeenCalled();
		});

		it("does not leak the key when the request throws", async () => {
			getMock.mockResolvedValue("KEY1");
			mockedAxios.get.mockRejectedValue(new Error("failed https://x/?api_key=KEY1"));
			const res: any = await broker.call("comicvine.testConnection", {});
			expect(res.ok).toBe(false);
			expect(JSON.stringify(res)).not.toContain("KEY1");
		});
	});

	it("getWeeklyPullList passes the Tor options from cfg, read once", async () => {
		getMock.mockImplementation(async (k: string) =>
			k === "network.tor.enabled" ? true : k === "network.tor.proxy" ? "socks5://h:9050" : undefined
		);
		const params = { startDate: "2026-01-07", currentPage: "1", pageSize: "10" };
		await broker.call("comicvine.getWeeklyPullList", params);
		await broker.call("comicvine.getWeeklyPullList", params);
		const mocked = scraping.getWeeklyPullList as jest.Mock;
		expect(mocked.mock.calls[0][1]).toEqual({ useTor: true, torProxy: "socks5://h:9050" });
		expect(getMock.mock.calls.filter(c => c[0] === "network.tor.proxy")).toHaveLength(1);
	});
	describe("getWeeklyPullList variant classification", () => {
		const week = [
			{ issueName: "A #1", issueUrl: "/comic/1/a-1" },
			{ issueName: "A #1 Cover B X Variant", issueUrl: "/comic/1/a-1?variant=11" },
			{ issueName: "A #1 1:25 Y Variant", issueUrl: "/comic/1/a-1?variant=12" },
			{ issueName: "B #2", issueUrl: "/comic/2/b-2" },
			{ issueName: "C #3", issueUrl: "/comic/3/c-3" },
		];
		beforeEach(() => (scraping.getWeeklyPullList as jest.Mock).mockResolvedValue(week));

		it("default: same items and order, with variant fields added", async () => {
			const res: any = await broker.call("comicvine.getWeeklyPullList", { startDate: "d", currentPage: "1", pageSize: "3" });
			expect(res.result.map((i: any) => i.issueName)).toEqual(["A #1", "A #1 Cover B X Variant", "A #1 1:25 Y Variant"]);
			expect(res.result[0]).toMatchObject({ isVariant: false, parentKey: "locg:1", variantCount: 2 });
			expect(res.result[2]).toMatchObject({ isVariant: true, variantKind: "incentive", incentiveRatio: "1:25" });
			expect(res.result[0]).not.toHaveProperty("variants");
		});

		it("groupVariants: paginates issues, variants folded under the primary", async () => {
			const res: any = await broker.call("comicvine.getWeeklyPullList", {
				startDate: "d", currentPage: "1", pageSize: "3", groupVariants: true,
			});
			expect(res.result.map((i: any) => i.issueName)).toEqual(["A #1", "B #2", "C #3"]);
			expect(res.result[0].variants.map((v: any) => v.variantId)).toEqual(["11", "12"]);
			expect(res.result[1].variants).toEqual([]);
		});
	});
	describe("comicvine.getIssuesForVolume", () => {
		const page = { data: { number_of_total_results: 250, results: [{ id: 1, cover_date: "2012-03-01" }] } };

		it("returns the first 100 issues as an array without an offset", async () => {
			mockedAxios.get.mockResolvedValue(page as any);
			const res: any = await broker.call("comicvine.getIssuesForVolume", { volumeId: 4050 });
			expect(res).toEqual([{ id: 1, cover_date: "2012-03-01", year: 2012, description: "", image: {} }]);
			expect((mockedAxios.get.mock.calls[0][1] as any).params).toMatchObject({ filter: "volume:4050", limit: 100, offset: 0 });
		});

		it("with an offset, reads that page and returns the total", async () => {
			mockedAxios.get.mockResolvedValue(page as any);
			const res: any = await broker.call("comicvine.getIssuesForVolume", { volumeId: 4050, offset: 200 });
			expect(res).toMatchObject({ total: 250, issues: [{ id: 1, year: 2012 }] });
			expect((mockedAxios.get.mock.calls[0][1] as any).params.offset).toBe(200);
		});

		it("a failure never carries the key", async () => {
			getMock.mockResolvedValue("CV_PAGE_KEY");
			const err = Object.assign(new Error("Request failed with status code 401"), {
				config: { url: "https://comicvine.gamespot.com/api/issues/?api_key=CV_PAGE_KEY" },
			});
			mockedAxios.get.mockRejectedValue(err);
			const thrown: any = await broker.call("comicvine.getIssuesForVolume", { volumeId: 1, offset: 0 }).catch((e) => e);
			expect(JSON.stringify({ ...thrown, message: thrown.message, data: thrown.data })).not.toContain("CV_PAGE_KEY");
		});
	});

	describe("error logs never carry the api key", () => {
		const KEY = "CV_SECRET_KEY";
		const axiosErr = () =>
			Object.assign(new Error("Request failed with status code 401"), {
				isAxiosError: true,
				config: { url: `https://comicvine.gamespot.com/api/issues?api_key=${KEY}`, params: { api_key: KEY } },
				request: { path: `/api/issues?api_key=${KEY}` },
				response: { status: 401, data: { error: "Invalid API Key" } },
			});
		let errSpy: jest.SpyInstance;
		let logSpy: jest.SpyInstance;
		const logged = () => JSON.stringify(errSpy.mock.calls.map((c) => c.map((x: any) => (x instanceof Error ? { ...x, message: x.message, stack: x.stack } : x))));

		beforeAll(() => {
			broker.createService({ name: "socket", actions: { broadcast: () => true } });
		});
		beforeEach(() => {
			getMock.mockResolvedValue(KEY);
			errSpy = jest.spyOn(console, "error").mockImplementation(() => {});
			logSpy = jest.spyOn(console, "log").mockImplementation(() => {});
		});
		afterEach(() => {
			errSpy.mockRestore();
			logSpy.mockRestore();
		});

		it("getStoryArcs logs only message and status", async () => {
			(mockedAxios as unknown as jest.Mock).mockRejectedValueOnce(axiosErr());
			await broker.call("comicvine.getStoryArcs", { volumeUrl: "https://comicvine.gamespot.com/api/volume/4050-1/", volumeId: 1 });
			expect(errSpy).toHaveBeenCalled();
			expect(logged()).not.toContain(KEY);
			expect(logged()).toContain("401");
		});

		it("volumeBasedSearch logs only message and status", async () => {
			const orig = service.fetchVolumesFromCV;
			service.fetchVolumesFromCV = jest.fn().mockRejectedValue(axiosErr());
			try {
				await broker
					.call("comicvine.volumeBasedSearch", {
						scorerConfiguration: { searchParams: { name: "x", year: "2000" } },
						rawFileDetails: {},
					})
					.catch((): void => undefined);
			} finally {
				service.fetchVolumesFromCV = orig;
			}
			expect(errSpy).toHaveBeenCalled();
			expect(logged()).not.toContain(KEY);
		});

		it("volumeBasedSearch rethrows a sanitized error without config/url/api_key", async () => {
			const orig = service.fetchVolumesFromCV;
			const raw: any = axiosErr();
			raw.message = `Request failed for https://cv/api/volumes?api_key=${KEY}&x=1`;
			raw.code = "ERR_BAD_REQUEST";
			service.fetchVolumesFromCV = jest.fn().mockRejectedValue(raw);
			let caught: any;
			try {
				await broker.call("comicvine.volumeBasedSearch", {
					scorerConfiguration: { searchParams: { name: "x", year: "2000" } },
					rawFileDetails: {},
				});
			} catch (e) {
				caught = e;
			} finally {
				service.fetchVolumesFromCV = orig;
			}
			expect(caught).toBeDefined();
			const dump = JSON.stringify({ ...caught, message: caught.message, stack: caught.stack, data: caught.data });
			expect(dump).not.toContain(KEY);
			expect(caught.config).toBeUndefined();
			expect(caught.request).toBeUndefined();
			expect(caught.response).toBeUndefined();
			expect(caught.code).toBe("ERR_BAD_REQUEST");
			expect(caught.status ?? caught.data?.status).toBe(401);
			expect(caught.message).toContain("Request failed");
		});
	});
});
