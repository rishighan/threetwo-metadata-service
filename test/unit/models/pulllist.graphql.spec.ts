"use strict";

import { graphql } from "graphql";
import { makeExecutableSchema } from "@graphql-tools/schema";
import { typeDefs } from "../../../models/graphql/typedef";
import { resolvers } from "../../../models/graphql/resolvers";

const schema = makeExecutableSchema({ typeDefs, resolvers });

const actionResult = {
	result: [
		{
			issueName: "A #1",
			issueUrl: "/comic/1/a-1",
			coverImageUrl: "c1",
			publisher: "P",
			isVariant: false,
			parentKey: "locg:1",
			confidence: "high",
			variantCount: 1,
			variants: [
				{
					issueName: "A #1 1:25 Y Variant",
					issueUrl: "/comic/1/a-1?variant=12",
					coverImageUrl: "c12",
					isVariant: true,
					variantId: "12",
					variantKind: "incentive",
					variantLabel: "1:25 Y Variant",
					incentiveRatio: "1:25",
					parentKey: "locg:1",
					confidence: "high",
					variantCount: 1,
				},
			],
		},
	],
	meta: {},
};

describe("getWeeklyPullList GraphQL variant fields", () => {
	it("exposes the variant fields and forwards groupVariants", async () => {
		const call = jest.fn().mockResolvedValue(actionResult);
		const res = await graphql({
			schema,
			source: `query { getWeeklyPullList(input: { startDate: "d", currentPage: 1, pageSize: 5, groupVariants: true }) {
				result { name isVariant parentKey variantCount variantConfidence
					variants { name cover isVariant variantId variantKind variantLabel incentiveRatio parentKey } } } }`,
			contextValue: { broker: { call } },
		});
		expect(res.errors).toBeUndefined();
		expect(call.mock.calls[0][1]).toMatchObject({ groupVariants: true });
		const item = (res.data as any).getWeeklyPullList.result[0];
		expect(item).toMatchObject({ name: "A #1", isVariant: false, parentKey: "locg:1", variantCount: 1, variantConfidence: "high" });
		expect(item.variants[0]).toEqual({
			name: "A #1 1:25 Y Variant",
			cover: "c12",
			isVariant: true,
			variantId: "12",
			variantKind: "incentive",
			variantLabel: "1:25 Y Variant",
			incentiveRatio: "1:25",
			parentKey: "locg:1",
		});
	});

	it("old queries still work and groupVariants defaults to off", async () => {
		const call = jest.fn().mockResolvedValue({ result: [{ issueName: "A #1", publisher: "P", coverImageUrl: "c1" }], meta: {} });
		const res = await graphql({
			schema,
			source: `query { getWeeklyPullList(input: { startDate: "d", currentPage: 1, pageSize: 5 }) { result { name publisher cover variants { name } } } }`,
			contextValue: { broker: { call } },
		});
		expect(res.errors).toBeUndefined();
		expect(call.mock.calls[0][1].groupVariants).toBe(false);
		expect((res.data as any).getWeeklyPullList.result[0]).toEqual({ name: "A #1", publisher: "P", cover: "c1", variants: null });
	});
});
