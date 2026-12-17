"use strict";

import { Context, Service, ServiceBroker } from "moleculer";
import SettingsMixin from "../mixins/settings.mixin";
import { Hit, Kind, KINDS, Source, SOURCES, fanOut, mergeHits, parseQuery, rank } from "../utils/search.utils";
import { normaliseComicVine, normaliseGcdSeries, normaliseMetronSeries } from "../utils/search.normalise";

interface QueryParams { q: string; kind: Kind; sources?: Source[]; limit: number; page: number }
interface SourceRequest { q: string; title: string; kind: Kind; limit: number; page: number }
type Call = (action: string, params: object) => Promise<any>;
type Adapter = (call: Call, cfg: { get(key: string): Promise<unknown> }, r: SourceRequest) => Promise<Hit[]>;

const CV_FIELDS = "id,name,resource_type,issue_number,cover_date,start_year,publisher,image,volume,site_detail_url";
const CV_RESOURCES: Record<Kind, string> = { issue: "issue", trade: "issue", series: "volume", all: "issue,volume" };
// Metron and GCD only search series by name: not applicable to issue/trade searches.
const applies = (s: Source, k: Kind) => s === "comicvine" || k === "series" || k === "all";
const unconfigured = () => Object.assign(new Error("not configured"), { code: "SOURCE_UNCONFIGURED" });

/** One adapter per source: call the existing action over the broker, normalise its response. */
const ADAPTERS: Record<Source, Adapter> = {
	comicvine: async (call, cfg, r) => {
		if (!(await cfg.get("sources.comicvine.apiKey"))) throw unconfigured();
		const data = await call("comicvine.search", {
			query: r.q, resources: CV_RESOURCES[r.kind], format: "json", field_list: CV_FIELDS, limit: r.limit, page: r.page,
		});
		if (data?.status_code !== 1) throw new Error(`ComicVine status_code ${data?.status_code}`);
		return normaliseComicVine(data);
	},
	metron: async (call, _cfg, r) => normaliseMetronSeries(await call("v1.metron.searchSeries", { name: r.title, page: r.page })),
	gcd: async (call, _cfg, r) => normaliseGcdSeries(await call("v1.gcd.searchSeries", { name: r.title, page: r.page, limit: r.limit })),
};

/**
 * search.query: stateless fan-out over the metadata sources. Broker-only (core calls it);
 * not on the /api gateway whitelist.
 * Paging: `page` N is the union of page N of every source. `limit` is per source (Metron
 * ignores it and uses its own page size). kind "trade" filters after fetching, so a page can be short.
 */
export default class SearchService extends Service<{ sourceTimeoutMs: number }> {
	public constructor(public broker: ServiceBroker) {
		super(broker);
		this.parseServiceSchema({
			name: "search",
			mixins: [SettingsMixin],
			settings: { sourceTimeoutMs: 8000 },
			actions: {
				query: {
					visibility: "public",
					params: {
						q: { type: "string", trim: true, min: 1, max: 200 },
						kind: { type: "enum", values: [...KINDS], optional: true, default: "all" },
						sources: { type: "array", optional: true, min: 1, items: { type: "enum", values: [...SOURCES] } },
						limit: { type: "number", integer: true, min: 1, max: 50, optional: true, default: 20, convert: true },
						page: { type: "number", integer: true, min: 1, max: 50, optional: true, default: 1, convert: true },
					},
					handler: async (ctx: Context<QueryParams>) => {
						const { q, kind, limit, page } = ctx.params;
						const sources = [...new Set(ctx.params.sources ?? SOURCES)].filter((s) => applies(s, kind));
						const r: SourceRequest = { q, title: parseQuery(q).title || q, kind, limit, page };
						const run: Partial<Record<Source, () => Promise<Hit[]>>> = {};
						const timeout = this.settings.sourceTimeoutMs;
						const call: Call = (action, params) => ctx.call(action, params, { timeout });
						for (const s of sources) run[s] = () => ADAPTERS[s](call, (this as any).cfg, r);
						const { hits, status } = await fanOut(run, timeout);
						const wanted = hits.filter((h) => h.title?.trim() && (kind === "all" || h.format === kind));
						return { hits: rank(mergeHits(wanted), q), status };
					},
				},
			},
		});
	}
}
