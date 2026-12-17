import {
	Hit, fanOut, guessFormat, mergeHits, parseQuery, rank, sameHit, statusOf, SourceTimeoutError,
} from "../../../utils/search.utils";

const hit = (over: Partial<Hit>): Hit => ({
	source: "comicvine", kind: "issue", ids: { comicvine: 1 }, title: "Batman", url: "u", raw: {}, ...over,
});

describe("parseQuery", () => {
	it.each([
		["Batman", { title: "Batman" }],
		["Batman #12", { title: "Batman", number: "12" }],
		["Batman 12", { title: "Batman", number: "12" }],
		["Batman #012 (2011)", { title: "Batman", number: "012", year: 2011 }],
		["Batman 2011", { title: "Batman", year: 2011 }],
		["2000 AD", { title: "2000 AD" }],
		["Batman #0", { title: "Batman", number: "0" }],
		["Batman #1/2", { title: "Batman", number: "1/2" }],
		["Batman #-1", { title: "Batman", number: "-1" }],
		["Spider-Man 2099", { title: "Spider-Man 2099" }],
		["Spider-Man 2099 #1", { title: "Spider-Man 2099", number: "1" }],
		["Action Comics (1999)", { title: "Action Comics", year: 1999 }],
		["1984", { title: "1984" }],
	])("%s", (q, expected) => expect(parseQuery(q)).toEqual(expected));
});

describe("guessFormat", () => {
	it("series hits are series", () => expect(guessFormat("series", "Batman TPB")).toBe("series"));
	it("a TPB volume name means trade", () => expect(guessFormat("issue", undefined, "Batman TPB")).toBe("trade"));
	it("otherwise issue", () => expect(guessFormat("issue", "Ghost in the Machine", "Batman")).toBe("issue"));
});

describe("rank", () => {
	const ids = (hs: Hit[]) => hs.map((h) => h.url);

	it("puts the exact title first", () => {
		const hs = [hit({ url: "beyond", title: "Batman Beyond" }), hit({ url: "exact", title: "batman" })];
		expect(ids(rank(hs, "Batman"))).toEqual(["exact", "beyond"]);
	});

	it("ignores accents in the title match", () => {
		const hs = [hit({ url: "other", title: "Pokemon Adventures" }), hit({ url: "poke", title: "Pokémon" })];
		expect(ids(rank(hs, "Pokemon"))).toEqual(["poke", "other"]);
	});

	it("matches the issue number from #N or a trailing number, ignoring leading zeros", () => {
		const hs = [hit({ url: "1", issueNumber: "1" }), hit({ url: "12", issueNumber: "012" })];
		expect(ids(rank(hs, "Batman #12"))).toEqual(["12", "1"]);
		expect(ids(rank(hs, "Batman 12"))).toEqual(["12", "1"]);
	});

	it("uses the series name of an issue hit for the title match", () => {
		const hs = [
			hit({ url: "other", title: "Batman Beyond", issueNumber: "12" }),
			hit({ url: "story", title: "Ghost in the Machine", volume: { id: 9, name: "Batman" }, issueNumber: "12" }),
		];
		expect(ids(rank(hs, "Batman #12"))).toEqual(["story", "other"]);
	});

	it("then year, then source order, then input order", () => {
		const hs = [
			hit({ url: "gcd", source: "gcd" }),
			hit({ url: "metron", source: "metron" }),
			hit({ url: "cv-2", source: "comicvine" }),
			hit({ url: "year", source: "gcd", year: 2011 }),
			hit({ url: "cv-1", source: "comicvine" }),
		];
		expect(ids(rank(hs, "Batman (2011)"))).toEqual(["year", "cv-2", "cv-1", "metron", "gcd"]);
	});
});

describe("sameHit and mergeHits", () => {
	const cv = hit({ ids: { comicvine: 1 }, issueNumber: "12", year: 2012, publisher: "DC Comics", volume: { id: 5, name: "Batman" }, image: "cv.jpg", raw: { comicvine: "a" } });
	const gcd = hit({ source: "gcd", ids: { gcd: 7 }, title: "Batman", issueNumber: "012", year: 2012, publisher: "DC comics", upc: "761941", raw: { gcd: "b" } });

	it("links on exact publisher + series + number + year and merges ids, raw and missing fields", () => {
		expect(sameHit(cv, gcd)).toBe("link");
		const [m, ...rest] = mergeHits([cv, gcd]);
		expect(rest).toEqual([]);
		expect(m).toMatchObject({ source: "comicvine", ids: { comicvine: 1, gcd: 7 }, raw: { comicvine: "a", gcd: "b" }, image: "cv.jpg", upc: "761941" });
	});

	it("links on equal UPC or ISBN even when names differ", () => {
		expect(sameHit(hit({ upc: "1" }), hit({ title: "Other", upc: "1", ids: { gcd: 2 } }))).toBe("link");
		expect(sameHit(hit({ isbn: "9" }), hit({ title: "Other", isbn: "9", ids: { gcd: 2 } }))).toBe("link");
	});

	it("links on a shared source id", () => {
		expect(mergeHits([hit({}), hit({ title: "Dup" })])).toHaveLength(1);
	});

	it("does NOT merge a near miss (year differs): both stay, each names the other", () => {
		const other = { ...gcd, year: 2013 };
		expect(sameHit(cv, other)).toBe("suggest");
		const out = mergeHits([cv, other]);
		expect(out).toHaveLength(2);
		expect(out[0].possibleMatch).toEqual(["gcd:7"]);
		expect(out[1].possibleMatch).toEqual(["comicvine:1"]);
	});

	it("does not merge when the publisher is missing, and never mixes kinds", () => {
		expect(sameHit({ ...cv, publisher: undefined }, gcd)).toBe("suggest");
		expect(sameHit(cv, { ...gcd, kind: "series" })).toBe("none");
	});

	it("does not merge two same-source records that share name, publisher and year", () => {
		const v = (id: number): Hit => hit({ kind: "series", ids: { comicvine: id }, title: "Batman", publisher: "DC", year: 2011 });
		expect(sameHit(v(1), v(2))).toBe("none");
		expect(mergeHits([v(1), v(2)])).toHaveLength(2);
	});

	it("does not merge different CJK titles with the same publisher and year", () => {
		const a = hit({ kind: "series", title: "進撃の巨人", publisher: "Kodansha", year: 2010 });
		const b = hit({ kind: "series", source: "gcd", ids: { gcd: 2 }, title: "ベルセルク", publisher: "Kodansha", year: 2010 });
		expect(sameHit(a, b)).toBe("none");
	});

	it("does not merge two number-less issues or empty titles", () => {
		const a = hit({ publisher: "DC", year: 2012 });
		expect(sameHit(a, { ...a, source: "gcd", ids: { gcd: 2 } })).toBe("none");
		const blank = { ...a, title: "!!", issueNumber: "1" };
		expect(sameHit(blank, { ...blank, source: "gcd", ids: { gcd: 2 } })).toBe("none");
	});

	it("leaves unrelated hits alone", () => {
		const out = mergeHits([cv, hit({ ids: { metron: 3 }, source: "metron", title: "Superman" })]);
		expect(out).toHaveLength(2);
		expect(out.every((h) => h.possibleMatch === undefined)).toBe(true);
	});
});

describe("fanOut", () => {
	afterEach(() => jest.useRealTimers());

	it("keeps the hits of the ok source when one rejects and one times out", async () => {
		jest.useFakeTimers();
		const pending = fanOut({
			comicvine: async () => [hit({})],
			metron: async () => { throw new Error("boom"); },
			gcd: () => new Promise(() => undefined),
		}, 8000);
		await jest.advanceTimersByTimeAsync(8000);
		const { hits, status } = await pending;
		expect(jest.getTimerCount()).toBe(0);
		expect(hits).toEqual([hit({})]);
		expect(status).toEqual({ comicvine: "ok", metron: "error", gcd: "timeout" });
	});

	it("catches a synchronous throw", async () => {
		const { status } = await fanOut({ gcd: () => { throw new Error("sync"); } }, 10);
		expect(status).toEqual({ gcd: "error" });
	});
});

describe("statusOf", () => {
	it.each([
		[new SourceTimeoutError("t"), "timeout"],
		[{ code: 504, type: "REQUEST_TIMEOUT" }, "timeout"],
		[{ code: "SOURCE_UNCONFIGURED" }, "unconfigured"],
		[{ code: "METRON_AUTH_MISSING" }, "unconfigured"],
		[{ code: "GCD_NOT_CONFIGURED" }, "unconfigured"],
		[{ code: 404, type: "SERVICE_NOT_FOUND" }, "unconfigured"],
		[new Error("x"), "error"],
	])("%p -> %s", (err, expected) => expect(statusOf(err)).toBe(expected));
});
