import { normaliseComicVine, normaliseGcdSeries, normaliseMetronSeries } from "../../../utils/search.normalise";
import fs from "fs";
import path from "path";

const cvSearch = JSON.parse(fs.readFileSync(path.join(__dirname, "../../fixtures/comicvine-search.json"), "utf8"));

describe("normaliseComicVine", () => {
	const hits = normaliseComicVine(cvSearch);

	it("maps issue and volume results and drops other resource types", () => {
		expect(hits.map((h) => `${h.kind}:${h.ids.comicvine}`)).toEqual(["issue:359434", "series:42721", "issue:403215"]);
	});

	it("maps an issue", () => {
		expect(hits[0]).toEqual({
			source: "comicvine",
			kind: "issue",
			ids: { comicvine: 359434 },
			title: "Ghost in the Machine",
			issueNumber: "12",
			coverDate: "2012-10-31",
			year: 2012,
			format: "issue",
			volume: { id: 42721, name: "Batman" },
			image: "https://comicvine.gamespot.com/a/uploads/scale_small/6/67663/2563012-batman12.jpg",
			url: "https://comicvine.gamespot.com/batman-12-ghost-in-the-machine/4000-359434/",
			raw: { comicvine: cvSearch.results[0] },
		});
	});

	it("maps a volume to a series hit with publisher and start year", () => {
		expect(hits[1]).toMatchObject({ kind: "series", title: "Batman", year: 2011, publisher: "DC Comics", format: "series" });
	});

	it("guesses trade for an issue in a TPB volume", () => expect(hits[2].format).toBe("trade"));

	it("keeps the issue number a string and tolerates missing fields", () => {
		const [h] = normaliseComicVine({ results: [{ id: 1, resource_type: "issue", issue_number: 5 }] });
		expect(h).toMatchObject({ issueNumber: "5", year: undefined, volume: undefined, title: "" });
		expect(normaliseComicVine({} as any)).toEqual([]);
	});
});

describe("normaliseMetronSeries", () => {
	it("maps a series", () => {
		const r = {
			id: 2324, name: "Batman", sort_name: "Batman", volume: 3, year_began: 2016, year_end: null as number | null, issue_count: 158,
			publisher: { id: 2, name: "DC Comics" }, series_type: { id: 2, name: "Ongoing Series" },
			image: "https://static.metron.cloud/media/issue/2016/06/batman1.jpg", modified: "2024-01-01T00:00:00Z",
			resource_url: "https://metron.cloud/series/batman-2016/",
		};
		expect(normaliseMetronSeries({ count: 1, next: null, previous: null, results: [r] } as any)).toEqual([{
			source: "metron", kind: "series", ids: { metron: 2324 }, title: "Batman", year: 2016, publisher: "DC Comics",
			format: "series", image: r.image, url: r.resource_url, raw: { metron: r },
		}]);
	});
});

describe("normaliseMetronSeries without a name", () => {
	const base = { id: 7, year_began: 2016, publisher: { name: "DC" }, resource_url: "https://metron.cloud/series/x/" };
	const title = (r: object) => normaliseMetronSeries({ results: [{ ...base, ...r }] } as any)[0].title;

	it("falls back to sort_name, then to the series field", () => {
		expect(title({ sort_name: "Batman" })).toBe("Batman");
		expect(title({ series: "Batman (2016)" })).toBe("Batman (2016)");
	});
});

describe("normaliseGcdSeries", () => {
	it("maps a series and builds the comics.org url", () => {
		const r: any = { id: 105, name: "Batman", yearBegan: 1940, publisher: { id: 54, name: "DC" } };
		expect(normaliseGcdSeries({ count: 1, results: [r] })).toEqual([{
			source: "gcd", kind: "series", ids: { gcd: 105 }, title: "Batman", year: 1940, publisher: "DC",
			format: "series", url: "https://www.comics.org/series/105/", raw: { gcd: r },
		}]);
	});
});
