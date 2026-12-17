"use strict";

import { ServiceBroker } from "moleculer";
import ComicVineService from "../../../services/comicvine.service";

jest.mock("axios");
import axios from "axios";
jest.mock("../../../utils/scraping.utils", () => ({ getWeeklyPullList: jest.fn() }));
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe("comicvine hardening", () => {
	const broker = new ServiceBroker({ logger: false });
	const service: any = broker.createService(ComicVineService);
	broker.createService({ name: "socket", actions: { broadcast: jest.fn() } });

	beforeAll(async () => {
		await broker.start();
		service.cfg = { get: jest.fn().mockResolvedValue("KEY"), invalidate: jest.fn() };
	});
	afterAll(() => broker.stop());
	beforeEach(() => jest.clearAllMocks());

	it("fetchVolumesFromCV keeps the last (partial) page", async () => {
		const page = (n: number, count: number) => ({
			data: { number_of_total_results: 250, results: Array.from({ length: count }, (_, i) => `p${n}-${i}`) },
		});
		mockedAxios.request
			.mockResolvedValueOnce(page(1, 100) as any)
			.mockResolvedValueOnce(page(2, 100) as any)
			.mockResolvedValueOnce(page(3, 50) as any);
		const out = await service.fetchVolumesFromCV({ format: "json", query: "x", limit: "100", page: "1", resources: "volume" });
		expect(out).toHaveLength(250);
		expect(out[249]).toBe("p3-49");
	});

	it("comicvine.search rethrows a sanitized error that never carries the key", async () => {
		const err: any = new Error("failed https://comicvine.gamespot.com/api/search?api_key=FAKEKEY123&query=x");
		err.config = { url: "https://comicvine.gamespot.com/api/search?api_key=FAKEKEY123" };
		err.stack = `Error: api_key=FAKEKEY123\n    at x`;
		err.response = { status: 502, config: err.config };
		mockedAxios.request.mockRejectedValueOnce(err);
		const thrown: any = await broker.call("comicvine.search", { query: "x" }).catch((e) => e);
		expect(thrown.config).toBeUndefined();
		for (const text of [JSON.stringify(thrown), thrown.message, thrown.stack]) expect(text).not.toContain("FAKEKEY123");
		expect(thrown.status).toBe(502);
	});

	describe("caller-supplied volume URL", () => {
		const good = "https://comicvine.gamespot.com/api/volume/4050-1234/";
		const bad = [
			"https://attacker.example/api/volume/4050-1/",
			"http://comicvine.gamespot.com/api/volume/4050-1/",
			"https://comicvine.gamespot.com.evil.io/api/volume/4050-1/",
			"https://comicvine.gamespot.com@evil.io/api/volume/4050-1/",
			"https://comicvine.gamespot.com/other/path",
			"not a url",
		];

		it.each(["getVolumes", "getStoryArcs"])("%s sends the key only to the ComicVine API host", async action => {
			mockedAxios.request.mockResolvedValue({ data: { results: { issues: [] } } } as any);
			(mockedAxios as any).mockResolvedValue({ data: { results: { issues: [] } } });
			const param = { volumeURI: good, volumeUrl: good, fieldList: "id", volumeId: 1 };
			await broker.call(`comicvine.${action}`, param);
			const call: any = (action === "getVolumes" ? mockedAxios.request : (mockedAxios as any)).mock.calls[0][0];
			expect(call.url).toBe(good);
			expect(call.url).not.toContain("api_key");
			expect(call.params.api_key).toBe("KEY");
		});

		it.each(["getVolumes", "getStoryArcs"])("%s rejects any other host without calling out", async action => {
			for (const u of bad) {
				await expect(
					broker.call(`comicvine.${action}`, { volumeURI: u, volumeUrl: u, fieldList: "id", volumeId: 1 })
				).rejects.toThrow("Invalid ComicVine URL");
			}
			expect(mockedAxios.request).not.toHaveBeenCalled();
			expect(mockedAxios).not.toHaveBeenCalled();
		});
	});
});
