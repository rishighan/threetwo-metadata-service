"use strict";

import { classifyVariant, groupPullListByIssue, annotatePullList } from "../../../utils/locg.variant.utils";
// Real scrape of https://leagueofcomicgeeks.com/comics/new-comics/2026/12/09 (178 items).
import * as fs from "fs";
import * as path from "path";
const realWeek = JSON.parse(
	fs.readFileSync(path.join(__dirname, "../../fixtures/locg-pull-2026-12-09.json"), "utf8")
);

describe("classifyVariant: URL signal", () => {
	it("marks the base issue (no ?variant=) as not a variant, grouped by comic id", () => {
		expect(
			classifyVariant({
				issueName: "Amazing Spider-Man #1005",
				issueUrl: "/comic/9120953/the-amazing-spider-man-1005",
			})
		).toEqual({ isVariant: false, parentKey: "locg:9120953", confidence: "high" });
	});

	it("marks ?variant= as a variant with id, label, kind and ratio", () => {
		expect(
			classifyVariant({
				issueName: "Transformers #39 Cover D 1:25 Sid Kotian Variant",
				issueUrl: "/comic/5776090/transformers-39?variant=3299393",
			})
		).toEqual({
			isVariant: true,
			variantId: "3299393",
			variantKind: "incentive",
			variantLabel: "Cover D 1:25 Sid Kotian Variant",
			incentiveRatio: "1:25",
			parentKey: "locg:5776090",
			confidence: "high",
		});
	});

	it("accepts the GraphQL shape (name/url) and absolute URLs", () => {
		const c = classifyVariant({
			name: "Batgirl #26 Cover B Nogi San Variant",
			url: "https://leagueofcomicgeeks.com/comic/9307264/batgirl-26?variant=7004968",
		});
		expect(c).toMatchObject({ isVariant: true, variantKind: "cover", parentKey: "locg:9307264", variantId: "7004968" });
	});

	it("trusts the URL over the title: a series named 'Variant' is not a variant", () => {
		expect(classifyVariant({ issueName: "Variant Cover Club #1", issueUrl: "/comic/1/variant-cover-club-1" }))
			.toMatchObject({ isVariant: false, confidence: "high" });
	});

	it.each([
		["X-Files #1 Cover S 1:30 Clayton Crain Foil Virgin Variant", "incentive"],
		["Action Comics #1105 Cover D Juanjo López Foil Virgin Variant", "foil"],
		["Transformers #39 The Comic Mint Redcode Tribute Virgin Variant", "virgin"],
		["Black Cat #17 Pere Pérez Variant", "cover"],
		["Princess Murders #1 Cover E Blank Variant", "cover"],
		["Saga #1 Newsstand Edition", "newsstand"],
		["Saga #1 Second Printing", "reprint"],
		["Saga #1 2nd Print Variant", "reprint"],
		["Saga #1", "other"],
	])("kind of %s is %s", (issueName, kind) => {
		expect(classifyVariant({ issueName, issueUrl: "/comic/2/saga-1?variant=9" }).variantKind).toBe(kind);
	});
});

describe("classifyVariant: title fallback (no usable URL)", () => {
	it("detects variant words after the issue number at medium confidence", () => {
		expect(classifyVariant({ issueName: "Poison Ivy #50 Cover E Jim Lee Foil Variant" })).toEqual({
			isVariant: true,
			variantKind: "foil",
			variantLabel: "Cover E Jim Lee Foil Variant",
			parentKey: "title:poison ivy #50",
			confidence: "medium",
		});
	});

	it("groups the base issue under the same title key, low confidence", () => {
		expect(classifyVariant({ issueName: "Poison Ivy  #50", issueUrl: null })).toEqual({
			isVariant: false,
			parentKey: "title:poison ivy #50",
			confidence: "low",
		});
	});

	it("ignores 'Variant'/'Cover' in the series name", () => {
		expect(classifyVariant({ issueName: "Variant Cover Club #3" })).toMatchObject({ isVariant: false });
	});

	it("does not treat a plain one-shot subtitle as a variant", () => {
		expect(classifyVariant({ issueName: "Batman: The Long Halloween Special #1" })).toMatchObject({ isVariant: false });
	});

	it("survives empty input", () => {
		expect(classifyVariant({})).toEqual({ isVariant: false, parentKey: "title:", confidence: "low" });
	});
});

describe("groupPullListByIssue / annotatePullList", () => {
	const items = [
		{ issueName: "A #1", issueUrl: "/comic/1/a-1" },
		{ issueName: "A #1 Cover B X Variant", issueUrl: "/comic/1/a-1?variant=11" },
		{ issueName: "B #2 Cover B Y Variant", issueUrl: "/comic/2/b-2?variant=21" },
		{ issueName: "B #2", issueUrl: "/comic/2/b-2" },
		{ issueName: "A #1 1:25 Z Variant", issueUrl: "/comic/1/a-1?variant=12" },
	];

	it("groups in first-seen order with the non-variant as primary", () => {
		const groups = groupPullListByIssue(items);
		expect(groups.map(g => g.parentKey)).toEqual(["locg:1", "locg:2"]);
		expect(groups[0].primary.issueName).toBe("A #1");
		expect(groups[0].variants.map(v => v.issueUrl)).toEqual(["/comic/1/a-1?variant=11", "/comic/1/a-1?variant=12"]);
		expect(groups[1].primary.issueName).toBe("B #2");
		expect(groups[1].variants).toHaveLength(1);
	});

	it("annotate keeps order and items, adds fields and variantCount", () => {
		const out = annotatePullList(items);
		expect(out.map(i => i.issueName)).toEqual(items.map(i => i.issueName));
		expect(out[0]).toMatchObject({ isVariant: false, parentKey: "locg:1", variantCount: 2 });
		expect(out[2]).toMatchObject({ isVariant: true, parentKey: "locg:2", variantCount: 1, variantKind: "cover" });
		expect(items[0]).not.toHaveProperty("isVariant");
	});
});

describe("real LoCG week 2026/12/09", () => {
	const week = realWeek as Array<{ issueName: string; issueUrl: string }>;

	it("URL signal: 145 variants of 178, folded into 33 issues each with its base cover", () => {
		const cls = week.map(classifyVariant);
		expect(cls.filter(c => c.isVariant)).toHaveLength(145);
		const groups = groupPullListByIssue(week);
		expect(groups).toHaveLength(33);
		groups.forEach(g => expect(classifyVariant(g.primary).isVariant).toBe(false));
	});

	it("title fallback alone agrees with the URL signal on every real item", () => {
		const mismatches = week.filter(
			i => classifyVariant({ issueName: i.issueName }).isVariant !== i.issueUrl.includes("?variant=")
		);
		expect(mismatches.map(m => m.issueName)).toEqual([]);
		const keysByUrl = new Set(week.map(i => classifyVariant(i).parentKey)).size;
		const keysByTitle = new Set(week.map(i => classifyVariant({ issueName: i.issueName }).parentKey)).size;
		expect(keysByTitle).toBe(keysByUrl);
	});

	it("every variant gets a non-empty label and a kind", () => {
		week.map(classifyVariant)
			.filter(c => c.isVariant)
			.forEach(c => {
				expect(c.variantLabel).toBeTruthy();
				expect(c.variantKind).toBeTruthy();
			});
	});
});
