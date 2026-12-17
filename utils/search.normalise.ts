/**
 * Pure source -> Hit mappers. Each takes the response of an existing action unchanged.
 */
import { Hit, guessFormat } from "./search.utils";
import { MetronSeriesSearchResult } from "../types/metron.types";
import { GCDSeriesSearchResult } from "../types/gcd.types";

const yearOf = (v: unknown): number | undefined => Number(String(v ?? "").slice(0, 4)) || undefined;

/** comicvine.search response ({ results: [...] }, resources issue and/or volume). Other resource types are dropped. */
export const normaliseComicVine = (data: { results?: any[] }): Hit[] =>
	(data?.results ?? []).map(cvHit).filter((h): h is Hit => h !== undefined);

function cvHit(r: any): Hit | undefined {
	const base = { source: "comicvine" as const, ids: { comicvine: r.id }, image: r.image?.small_url, url: r.site_detail_url, raw: { comicvine: r } };
	if (r.resource_type === "volume") {
		return { ...base, kind: "series", title: r.name, year: yearOf(r.start_year), publisher: r.publisher?.name, format: "series" };
	}
	if (r.resource_type !== "issue") return undefined;
	return {
		...base,
		kind: "issue",
		title: r.name || r.volume?.name || "",
		issueNumber: r.issue_number == null ? undefined : String(r.issue_number),
		coverDate: r.cover_date ?? undefined,
		year: yearOf(r.cover_date),
		format: guessFormat("issue", r.name, r.volume?.name),
		volume: r.volume && { id: r.volume.id, name: r.volume.name },
	};
}

/** v1.metron.searchSeries response. */
export const normaliseMetronSeries = (data: MetronSeriesSearchResult): Hit[] =>
	(data?.results ?? []).map((r) => ({
		source: "metron", kind: "series", ids: { metron: r.id }, title: r.name || r.sort_name || (r as any).series, year: r.year_began || undefined,
		publisher: r.publisher?.name, format: "series", image: r.image || undefined, url: r.resource_url, raw: { metron: r },
	}));

/** v1.gcd.searchSeries response. GCD has no cover image for a series. */
export const normaliseGcdSeries = (data: GCDSeriesSearchResult): Hit[] =>
	(data?.results ?? []).map((r) => ({
		source: "gcd", kind: "series", ids: { gcd: r.id }, title: r.name, year: r.yearBegan ?? undefined,
		publisher: r.publisher?.name, format: "series", url: `https://www.comics.org/series/${r.id}/`, raw: { gcd: r },
	}));
