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
});
