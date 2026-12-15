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
			await broker.call("comicvine.getStoryArcs", { volumeUrl: "https://cv/volume/1/", volumeId: 1 });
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
