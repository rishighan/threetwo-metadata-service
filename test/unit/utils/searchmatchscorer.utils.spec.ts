import { EventEmitter } from "events";

jest.mock("https");
import https from "https";
import { matchScorer, safeTempFileName } from "../../../utils/searchmatchscorer.utils";

describe("searchmatchscorer temp file safety", () => {
	it("keeps traversal out of the temp file name", () => {
		const name = safeTempFileName(7, "../../etc/x");
		expect(name).toBe("7_x.jpg");
		expect(safeTempFileName(7, "..\\..\\a b/../c")).not.toMatch(/[\\/ ]/);
	});

	it("resolves (does not hang) when the image download fails", async () => {
		const req: any = new EventEmitter();
		req.setTimeout = jest.fn();
		(https.get as jest.Mock).mockImplementation(() => {
			process.nextTick(() => req.emit("error", new Error("ECONNRESET")));
			return req;
		});
		const match: any = { id: 1, name: "a", image: { small_url: "https://x/y.jpg" } };
		const out = await matchScorer([match], { name: "a" }, { name: "../x", cover: { filePath: "c" } });
		expect(out).toEqual([match]);
		expect(req.setTimeout).toHaveBeenCalled();
	});
});
