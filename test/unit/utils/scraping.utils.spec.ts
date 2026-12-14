"use strict";

const mockPage = {
	setExtraHTTPHeaders: jest.fn(),
	setUserAgent: jest.fn(),
	setViewport: jest.fn(),
	goto: jest.fn(),
	waitForSelector: jest.fn(),
	evaluate: jest.fn().mockResolvedValue([]),
};
const mockBrowser = {
	newPage: jest.fn().mockResolvedValue(mockPage),
	close: jest.fn(),
};
const mockLaunch = jest.fn().mockResolvedValue(mockBrowser);

jest.mock("puppeteer-extra", () => ({
	__esModule: true,
	default: { use: jest.fn(), launch: (...a: any[]) => mockLaunch(...a) },
}));
jest.mock("puppeteer-extra-plugin-stealth", () => ({ __esModule: true, default: jest.fn() }));

import { getWeeklyPullList } from "../../../utils/scraping.utils";

describe("getWeeklyPullList Tor options", () => {
	beforeEach(() => {
		mockLaunch.mockClear();
		mockBrowser.newPage.mockClear();
	});

	it("launches with --proxy-server when useTor and a proxy are given", async () => {
		await getWeeklyPullList("http://x", { useTor: true, torProxy: "socks5://h:9050" });
		expect(mockLaunch.mock.calls[0][0].args).toContain("--proxy-server=socks5://h:9050");
	});

	it("has no proxy arg when useTor is false", async () => {
		await getWeeklyPullList("http://x", { useTor: false, torProxy: "socks5://h:9050" });
		const args: string[] = mockLaunch.mock.calls[0][0].args;
		expect(args.some(a => a.startsWith("--proxy-server"))).toBe(false);
	});

	it("has no proxy arg when no options are given", async () => {
		await getWeeklyPullList("http://x");
		const args: string[] = mockLaunch.mock.calls[0][0].args;
		expect(args.some(a => a.startsWith("--proxy-server"))).toBe(false);
	});

	it("rejects when useTor is set with an empty proxy, without launching", async () => {
		await expect(getWeeklyPullList("http://x", { useTor: true, torProxy: "" })).rejects.toThrow(
			"Tor enabled but network.tor.proxy is empty"
		);
		expect(mockLaunch).not.toHaveBeenCalled();
	});
});
