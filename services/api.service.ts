import { Service, ServiceBroker } from "moleculer";
import ApiGateway from "moleculer-web";
import { corsOrigins } from "../utils/cors.utils";

/** The only actions reachable over HTTP /api: what the frontend calls. */
export const API_WHITELIST = [
	"comicvine.search",
	"comicvine.getVolumes",
	"comicvine.getIssuesForVolume",
	"comicvine.getResource",
	"comicvine.volumeBasedSearch",
	"v1.metron.fetchResource",
];

export default class ApiService extends Service {
	public constructor(broker: ServiceBroker) {
		super(broker);
		this.parseServiceSchema({
			name: "api",
			mixins: [ApiGateway],
			// More info about settings: https://moleculer.services/docs/0.14/moleculer-web.html
			settings: {
				port: process.env.PORT || 3080,

				routes: [
					{
						path: "/api",
						whitelist: API_WHITELIST,
						use: [],
						mergeParams: true,
						cors: {
							origin: corsOrigins(),
							methods: [
								"GET",
								"OPTIONS",
								"POST",
								"PUT",
								"DELETE",
							],
							allowedHeaders: ["*"],
							exposedHeaders: [],
							credentials: false,
							maxAge: 3600,
						},

						authentication: false,
						authorization: false,
						autoAliases: true,

						aliases: {},
						callingOptions: {},

						bodyParsers: {
							json: {
								strict: false,
								limit: "1MB",
							},
							urlencoded: {
								extended: true,
								limit: "1MB",
							},
						},
						mappingPolicy: "all", // Available values: "all", "restrict"

						// Enable/disable logging
						logging: true,
					},
					// GraphQL Gateway endpoint with schema stitching
					{
						path: "/graphql",
						whitelist: ["gateway.query"],
						cors: {
							origin: corsOrigins(),
							methods: ["GET", "POST", "OPTIONS"],
							allowedHeaders: ["*"],
							exposedHeaders: [],
							credentials: false,
							maxAge: 3600,
						},
						aliases: {
							"POST /": async (req: any, res: any) => {
								try {
									const { query, variables, operationName } = req.body;

									const result = await req.$ctx.broker.call("gateway.query", {
										query,
										variables,
										operationName,
									});

									res.setHeader("Content-Type", "application/json");
									res.end(JSON.stringify(result));
								} catch (error: any) {
									res.statusCode = 500;
									res.setHeader("Content-Type", "application/json");
									res.end(JSON.stringify({
										errors: [{
											message: error.message,
											extensions: {
												code: error.code || "INTERNAL_SERVER_ERROR",
											},
										}],
									}));
								}
							},
							"GET /": async (req: any, res: any) => {
								// Support GraphQL Playground/introspection via GET
								const query = req.$params.query;
								const variables = req.$params.variables
									? JSON.parse(req.$params.variables)
									: undefined;
								const operationName = req.$params.operationName;

								try {
									const result = await req.$ctx.broker.call("gateway.query", {
										query,
										variables,
										operationName,
									});

									res.setHeader("Content-Type", "application/json");
									res.end(JSON.stringify(result));
								} catch (error: any) {
									res.statusCode = 500;
									res.setHeader("Content-Type", "application/json");
									res.end(JSON.stringify({
										errors: [{
											message: error.message,
											extensions: {
												code: error.code || "INTERNAL_SERVER_ERROR",
											},
										}],
									}));
								}
							},
						},
						bodyParsers: {
							json: {
								strict: false,
								limit: "1MB",
							},
						},
						mappingPolicy: "restrict",
						logging: true,
					},
					// Standalone metadata GraphQL endpoint (no stitching)
					// This endpoint exposes only the local metadata schema for external services to stitch
					{
						path: "/metadata-graphql",
						whitelist: ["gateway.queryLocal"],
						cors: {
							origin: corsOrigins(),
							methods: ["GET", "POST", "OPTIONS"],
							allowedHeaders: ["*"],
							exposedHeaders: [],
							credentials: false,
							maxAge: 3600,
						},
						aliases: {
							"POST /": async (req: any, res: any) => {
								try {
									const { query, variables, operationName } = req.body;

									const result = await req.$ctx.broker.call("gateway.queryLocal", {
										query,
										variables,
										operationName,
									});

									res.setHeader("Content-Type", "application/json");
									res.end(JSON.stringify(result));
								} catch (error: any) {
									res.statusCode = 500;
									res.setHeader("Content-Type", "application/json");
									res.end(JSON.stringify({
										errors: [{
											message: error.message,
											extensions: {
												code: error.code || "INTERNAL_SERVER_ERROR",
											},
										}],
									}));
								}
							},
							"GET /": async (req: any, res: any) => {
								// Support GraphQL Playground/introspection via GET
								const query = req.$params.query;
								const variables = req.$params.variables
									? JSON.parse(req.$params.variables)
									: undefined;
								const operationName = req.$params.operationName;

								try {
									const result = await req.$ctx.broker.call("gateway.queryLocal", {
										query,
										variables,
										operationName,
									});

									res.setHeader("Content-Type", "application/json");
									res.end(JSON.stringify(result));
								} catch (error: any) {
									res.statusCode = 500;
									res.setHeader("Content-Type", "application/json");
									res.end(JSON.stringify({
										errors: [{
											message: error.message,
											extensions: {
												code: error.code || "INTERNAL_SERVER_ERROR",
											},
										}],
									}));
								}
							},
						},
						bodyParsers: {
							json: {
								strict: false,
								limit: "1MB",
							},
						},
						mappingPolicy: "restrict",
						logging: true,
					},
				],
				// Do not log client side errors (does not log an error response when the error.code is 400<=X<500)
				log4XXResponses: false,
				// Logging the request parameters. Set to any log level to enable it. E.g. "info"
				logRequestParams: null,
				logResponseData: null,
				assets: {
					folder: "public",
					options: {},
				},
			},

		} as any);
	}
}
