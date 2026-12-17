const CV_API_HOST = "comicvine.gamespot.com";

/**
 * Returns the ComicVine API URL (no query, no hash) for a caller-supplied
 * api_detail_url, or throws. Only https://comicvine.gamespot.com/api/... is accepted,
 * so the stored API key can never be sent to another host.
 */
export const toComicVineApiUrl = (input: unknown): string => {
	let url: URL;
	try {
		url = new URL(String(input));
	} catch {
		throw new Error("Invalid ComicVine URL");
	}
	const ok =
		url.protocol === "https:" &&
		url.hostname === CV_API_HOST &&
		url.port === "" &&
		!url.username &&
		!url.password &&
		url.pathname.startsWith("/api/");
	if (!ok) throw new Error("Invalid ComicVine URL");
	return `${url.origin}${url.pathname}`;
};
