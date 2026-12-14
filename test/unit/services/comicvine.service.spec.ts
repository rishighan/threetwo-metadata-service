"use strict";

import { ServiceBroker } from "moleculer";
import ComicVineService from "../../../services/comicvine.service";

jest.mock("axios");
import axios from "axios";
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
});
