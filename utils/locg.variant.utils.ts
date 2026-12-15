/**
 * Variant-cover detection for League of Comic Geeks pull-list items.
 *
 * Signals, strongest first (checked against a real scrape of new-comics/2026/12/09):
 * 1. URL: LoCG links a variant as `/comic/<comicId>/<slug>?variant=<variantId>` and the
 *    base cover as `/comic/<comicId>/<slug>`. The comic id is the issue grouping key.
 * 2. Title (fallback when the URL is missing or has no comic id): the text after
 *    `#<issue>` holds the variant words ("Cover B ...", "1:25 ...", "... Virgin Variant").
 *    Only that suffix is read, so "Variant" or "Cover" inside a series name does not count.
 */

export type VariantKind = "cover" | "incentive" | "virgin" | "foil" | "newsstand" | "reprint" | "other";
export type VariantConfidence = "high" | "medium" | "low";

export interface PullListItemLike {
	issueName?: string | null;
	issueUrl?: string | null;
	name?: string | null;
	url?: string | null;
}

export interface VariantClassification {
	isVariant: boolean;
	variantKind?: VariantKind;
	variantLabel?: string;
	variantId?: string;
	incentiveRatio?: string;
	/** Issue grouping key: `locg:<comicId>` from the URL, else `title:<series #issue>`. */
	parentKey: string;
	confidence: VariantConfidence;
}

const URL_RE = /\/comic\/(\d+)(?:\/[^?#]*)?(?:\?([^#]*))?/;
const RATIO_RE = /\b(1:\d+)\b/;
const REPRINT_RE = /\b(?:\d+(?:st|nd|rd|th)|second|third|fourth|fifth)\s+print(?:ing)?\b|\breprint\b/i;
const TITLE_VARIANT_RE =
	/\bvariant\b|\bcover\s+[b-z]\b|\b1:\d+\b|\bvirgin\b|\bfoil\b|\bnewsstand\b|\breprint\b|\b(?:\d+(?:st|nd|rd|th)|second|third|fourth|fifth)\s+print(?:ing)?\b/i;

const norm = (s: string) => s.replace(/[\s ﻿]+/g, " ").trim();

/** Split "Series #12 Cover B Foo Variant" into the "series #12" key part and the suffix. */
function splitTitle(name: string): { key: string; suffix: string } {
	const m = /^(.*?)\s*#\s*(\S+)\s*(.*)$/.exec(name);
	if (!m) return { key: norm(name).toLowerCase(), suffix: "" };
	return { key: `${norm(m[1]).toLowerCase()} #${m[2].toLowerCase()}`, suffix: norm(m[3]) };
}

function kindOf(label: string): VariantKind {
	if (REPRINT_RE.test(label)) return "reprint";
	if (/\bnewsstand\b/i.test(label)) return "newsstand";
	if (RATIO_RE.test(label) || /\b(?:incentive|ratio)\b/i.test(label)) return "incentive";
	if (/\bfoil\b/i.test(label)) return "foil";
	if (/\bvirgin\b/i.test(label)) return "virgin";
	if (/\bvariant\b|\bcover\s+[a-z]\b|\bblank\b/i.test(label)) return "cover";
	return "other";
}

function details(suffix: string) {
	const out: Pick<VariantClassification, "variantKind" | "variantLabel" | "incentiveRatio"> = {
		variantKind: kindOf(suffix),
	};
	if (suffix) out.variantLabel = suffix;
	const ratio = RATIO_RE.exec(suffix);
	if (ratio) out.incentiveRatio = ratio[1];
	return out;
}

export function classifyVariant(item: PullListItemLike): VariantClassification {
	const name = item.issueName ?? item.name ?? "";
	const url = item.issueUrl ?? item.url ?? "";
	const { key, suffix } = splitTitle(name);

	const m = url ? URL_RE.exec(url) : null;
	if (m) {
		const parentKey = `locg:${m[1]}`;
		const variantId = new URLSearchParams(m[2] ?? "").get("variant");
		if (!variantId) return { isVariant: false, parentKey, confidence: "high" };
		return { isVariant: true, variantId, ...details(suffix), parentKey, confidence: "high" };
	}

	const parentKey = `title:${key}`;
	if (suffix && TITLE_VARIANT_RE.test(suffix)) {
		return { isVariant: true, ...details(suffix), parentKey, confidence: "medium" };
	}
	return { isVariant: false, parentKey, confidence: "low" };
}

export interface IssueGroup<T> {
	parentKey: string;
	/** The base (non-variant) cover; the first item when the base is not in the list. */
	primary: T;
	variants: T[];
}

/** One group per issue, in first-seen order; input order is kept inside each group. */
export function groupPullListByIssue<T extends PullListItemLike>(items: T[]): IssueGroup<T>[] {
	const byKey = new Map<string, T[]>();
	for (const item of items) {
		const k = classifyVariant(item).parentKey;
		const list = byKey.get(k);
		if (list) list.push(item);
		else byKey.set(k, [item]);
	}
	return Array.from(byKey, ([parentKey, members]) => {
		const primary = members.find(i => !classifyVariant(i).isVariant) ?? members[0];
		return { parentKey, primary, variants: members.filter(i => i !== primary) };
	});
}

export type AnnotatedPullListItem<T> = T & VariantClassification & { variantCount: number };

/** New objects with the classification and the issue's variant count; order and items unchanged. */
export function annotatePullList<T extends PullListItemLike>(items: T[]): AnnotatedPullListItem<T>[] {
	const cls = items.map(classifyVariant);
	const counts = new Map<string, number>();
	cls.forEach(c => counts.set(c.parentKey, (counts.get(c.parentKey) ?? 0) + (c.isVariant ? 1 : 0)));
	return items.map((item, i) => ({ ...item, ...cls[i], variantCount: counts.get(cls[i].parentKey) ?? 0 }));
}
