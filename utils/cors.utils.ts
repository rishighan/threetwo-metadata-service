/** Allowed browser origins from a comma-separated list (CORS_ORIGINS). Empty means none; "*" is never allowed. */
export const corsOrigins = (value: string | undefined = process.env.CORS_ORIGINS): string[] =>
	(value ?? "")
		.split(",")
		.map(o => o.trim())
		.filter(o => o && o !== "*");
