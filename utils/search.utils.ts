/**
 * Source-neutral search hits and the pure functions over them: query parsing,
 * ranking, cross-source merge and the parallel fan-out with a per-source timeout.
 */

export const SOURCES = ["comicvine", "metron", "gcd"] as const;
export type Source = typeof SOURCES[number];
export const KINDS = ["issue", "trade", "series", "all"] as const;
export type Kind = typeof KINDS[number];
export type Format = "issue" | "trade" | "series";
export type SourceStatus = "ok" | "timeout" | "error" | "unconfigured";

export interface Hit {
	source: Source; // the source this hit came from (the first one, for a merged hit)
	kind: "issue" | "series";
	ids: Partial<Record<Source, number>>;
	title: string; // series name for a series hit, issue name (or series name) for an issue hit
	issueNumber?: string;
	year?: number;
	coverDate?: string;
	publisher?: string;
	format?: Format; // a guess: the canonicalMetadata.format value
	volume?: { id: number; name: string };
	upc?: string;
	isbn?: string;
	image?: string;
	url: string;
	raw: Partial<Record<Source, unknown>>; // unchanged source record, stored later as sourcedMetadata.<source>
	possibleMatch?: string[]; // keys of near-miss hits from other sources (never merged)
}

/** Accents dropped, lowercase, anything but letters and digits (any script) to single spaces. */
export const norm = (s = ""): string =>
	s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** "012" -> "12"; "1.5" and "1A" keep their tail. */
export const normNumber = (s = ""): string => s.trim().toLowerCase().replace(/^0+(?=\d)/, "");

const cut = (s: string, m: RegExpMatchArray): string => (s.slice(0, m.index) + s.slice(m.index + m[0].length)).trim();

/**
 * Splits "Batman #12 (2011)" into title, issue number and year. A trailing "(YYYY)" is a year;
 * a bare trailing YYYY is a year only with no #N, a title before it, and not in the future
 * ("Spider-Man 2099" keeps its title). Without #N, a trailing 1-3 digit number is the issue.
 */
export function parseQuery(q: string): { title: string; number?: string; year?: number } {
	let rest = q.trim();
	let year: number | undefined;
	const paren = rest.match(/\(((?:19|20)\d{2})\)$/);
	if (paren) [year, rest] = [Number(paren[1]), cut(rest, paren)];
	const hash = rest.match(/#\s*(-?\d+(?:[./]\d+)?[a-z]*)/i);
	if (hash) rest = cut(rest, hash);
	const bare = !year && !hash && rest.match(/\s((?:19|20)\d{2})$/);
	if (bare && Number(bare[1]) <= new Date().getFullYear() + 1) [year, rest] = [Number(bare[1]), cut(rest, bare)];
	const trailing = !hash && rest.match(/\s(\d{1,3}[a-z]?)$/i);
	if (trailing) rest = cut(rest, trailing);
	const number = hash ? hash[1] : trailing ? trailing[1] : undefined;
	return { title: rest, ...(number !== undefined && { number }), ...(year && { year }) };
}

/** "series" for a series hit; "trade" when the name says it is a collected edition. */
export const guessFormat = (kind: Hit["kind"], ...names: (string | undefined)[]): Format =>
	kind === "series" ? "series"
		: /\b(tpb|trade paperback|hardcover|hc|omnibus|graphic novel)\b/i.test(names.join(" ")) ? "trade" : "issue";

export const seriesName = (h: Hit): string => (h.kind === "series" ? h.title : h.volume?.name ?? h.title);
export const hitKey = (h: Hit): string => `${h.source}:${h.ids[h.source]}`;

/** Order: exact series title, issue number, year (each only when the query has it), source order, input order. */
export function rank(hits: Hit[], q: string): Hit[] {
	const p = parseQuery(q);
	const title = norm(p.title);
	const score = (h: Hit): number[] => [
		title && (norm(seriesName(h)) === title || norm(h.title) === title) ? 1 : 0,
		p.number !== undefined && normNumber(h.issueNumber) === normNumber(p.number) ? 1 : 0,
		p.year !== undefined && h.year === p.year ? 1 : 0,
		-SOURCES.indexOf(h.source),
	];
	return hits
		.map((h, i) => ({ h, s: [...score(h), -i] }))
		.sort((a, b) => {
			const d = a.s.findIndex((v, k) => v !== b.s[k]);
			return d < 0 ? 0 : b.s[d] - a.s[d];
		})
		.map((x) => x.h);
}

/**
 * "link" (same record): a shared source id; or, across different sources only, equal UPC or ISBN,
 * or equal publisher + series + issue number + year. "suggest" (near miss, other source): same
 * series and issue number only. Kinds never mix; an empty series name or issue number never matches.
 */
export function sameHit(a: Hit, b: Hit): "link" | "suggest" | "none" {
	if (a.kind !== b.kind) return "none";
	if (SOURCES.some((s) => a.ids[s] !== undefined && a.ids[s] === b.ids[s])) return "link";
	if (SOURCES.some((s) => a.ids[s] !== undefined && b.ids[s] !== undefined)) return "none"; // same source, different record
	if ((a.upc && a.upc === b.upc) || (a.isbn && a.isbn === b.isbn)) return "link";
	const series = norm(seriesName(a));
	const number = normNumber(a.issueNumber);
	if (!series || (a.kind === "issue" && !number)) return "none";
	if (series !== norm(seriesName(b)) || number !== normNumber(b.issueNumber)) return "none";
	const full = a.publisher && a.year && norm(a.publisher) === norm(b.publisher) && a.year === b.year;
	return full ? "link" : "suggest";
}

/** b's defined fields under a's: a wins, b fills gaps, ids and raw are unioned. */
const fold = (a: Hit, b: Hit): Hit => {
	const out: any = { ...a, ids: { ...b.ids, ...a.ids }, raw: { ...b.raw, ...a.raw } };
	for (const [k, v] of Object.entries(b)) if (out[k] === undefined) out[k] = v;
	return out;
};

/** Folds linked hits into one; near misses stay separate and get possibleMatch. */
export function mergeHits(hits: Hit[]): Hit[] {
	const out: Hit[] = [];
	for (const h of hits) {
		const i = out.findIndex((m) => sameHit(m, h) === "link");
		if (i < 0) out.push(h);
		else out[i] = fold(out[i], h);
	}
	return out.map((h) => {
		const near = out.filter((o) => o !== h && sameHit(h, o) === "suggest").map(hitKey);
		return near.length ? { ...h, possibleMatch: near } : h;
	});
}

export class SourceTimeoutError extends Error {
	public code = "SOURCE_TIMEOUT";
}

const UNCONFIGURED = ["SOURCE_UNCONFIGURED", "METRON_AUTH_MISSING", "GCD_NOT_CONFIGURED", "SERVICE_NOT_FOUND"];
export const statusOf = (err: any): SourceStatus =>
	err instanceof SourceTimeoutError || err?.type === "REQUEST_TIMEOUT" ? "timeout"
		: UNCONFIGURED.includes(err?.code) || UNCONFIGURED.includes(err?.type) ? "unconfigured" : "error";

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
	let timer: NodeJS.Timeout;
	const timeout = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new SourceTimeoutError(`timed out after ${ms}ms`)), ms);
	});
	return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/** Runs every source in parallel; a failing or slow source only sets its own status. */
export async function fanOut(
	adapters: Partial<Record<Source, () => Promise<Hit[]>>>,
	timeoutMs: number
): Promise<{ hits: Hit[]; status: Partial<Record<Source, SourceStatus>> }> {
	const entries = Object.entries(adapters) as [Source, () => Promise<Hit[]>][];
	const results = await Promise.all(entries.map(([source, run]) =>
		withTimeout(Promise.resolve().then(run), timeoutMs).then(
			(hits) => ({ source, hits, status: "ok" as SourceStatus }),
			(err) => ({ source, hits: [] as Hit[], status: statusOf(err) })
		)
	));
	const status: Partial<Record<Source, SourceStatus>> = {};
	for (const r of results) status[r.source] = r.status;
	return { hits: ([] as Hit[]).concat(...results.map((r) => r.hits)), status };
}
