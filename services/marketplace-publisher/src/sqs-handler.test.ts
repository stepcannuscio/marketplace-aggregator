import { describe, expect, it, vi } from "vitest";
import type { Listing } from "@marketplace/shared";

import { createMarketplacePublisherSqsHandler } from "./sqs-handler.js";
import type { MarketplacePublishDelivery } from "./publish.js";

function listingFixture(overrides: Partial<Listing> = {}): Listing {
  return {
    id: "lst_1",
    sellerId: "demo-seller",
    title: "Desk lamp",
    description: "A nice lamp",
    price: { amount: 42, currency: "USD" },
    quantity: 2,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    publishState: "PENDING",
    recentActivity: [],
    ...overrides,
  };
}

function sqsRecord(messageId: string, listing: Listing = listingFixture()) {
  return {
    messageId,
    body: JSON.stringify({
      listingId: listing.id,
      listing,
      publishIdempotencyKey: `publish-${listing.id}`,
    }),
  };
}

describe("createMarketplacePublisherSqsHandler", () => {
  it("returns empty batchItemFailures for a successful publish", async () => {
    const deliver = vi.fn<MarketplacePublishDelivery>().mockResolvedValue({
      status: 201,
      marketplaceListingId: "mock_lst_1",
    });
    const handler = createMarketplacePublisherSqsHandler({ deliver });

    const response = await handler({ Records: [sqsRecord("msg-1")] });

    expect(response.batchItemFailures).toEqual([]);
    expect(deliver).toHaveBeenCalledOnce();
  });

  it("adds the messageId to batchItemFailures for a retryable failure", async () => {
    const deliver = vi.fn<MarketplacePublishDelivery>().mockResolvedValue({
      status: 503,
    });
    const handler = createMarketplacePublisherSqsHandler({ deliver });

    const response = await handler({ Records: [sqsRecord("msg-2")] });

    expect(response.batchItemFailures).toEqual([
      { itemIdentifier: "msg-2" },
    ]);
  });

  it("returns empty batchItemFailures for a terminal failure (consumed without retry)", async () => {
    const deliver = vi.fn<MarketplacePublishDelivery>().mockResolvedValue({
      status: 422,
    });
    const handler = createMarketplacePublisherSqsHandler({ deliver });

    const response = await handler({ Records: [sqsRecord("msg-3")] });

    expect(response.batchItemFailures).toEqual([]);
  });

  it("returns empty batchItemFailures for an already-published duplicate", async () => {
    const deliver = vi.fn<MarketplacePublishDelivery>();
    const handler = createMarketplacePublisherSqsHandler({ deliver });
    const published = listingFixture({
      publishState: "PUBLISHED",
      marketplaceListingId: "mock_lst_1",
    });

    const response = await handler({
      Records: [sqsRecord("msg-4", published)],
    });

    expect(response.batchItemFailures).toEqual([]);
    expect(deliver).not.toHaveBeenCalled();
  });

  it("consumes records with malformed JSON without throwing", async () => {
    const deliver = vi.fn<MarketplacePublishDelivery>();
    const handler = createMarketplacePublisherSqsHandler({ deliver });

    const response = await handler({
      Records: [{ messageId: "msg-bad", body: "not json {{" }],
    });

    expect(response.batchItemFailures).toEqual([]);
    expect(deliver).not.toHaveBeenCalled();
  });

  it("processes a mixed batch and reports per-record outcomes correctly", async () => {
    let callCount = 0;
    const deliver = vi.fn<MarketplacePublishDelivery>().mockImplementation(() => {
      callCount++;
      if (callCount === 1) return Promise.resolve({ status: 201, marketplaceListingId: "mock_1" });
      if (callCount === 2) return Promise.resolve({ status: 503 });
      return Promise.resolve({ status: 422 });
    });
    const handler = createMarketplacePublisherSqsHandler({ deliver });

    const l1 = listingFixture({ id: "lst_1" });
    const l2 = listingFixture({ id: "lst_2" });
    const l3 = listingFixture({ id: "lst_3" });

    const response = await handler({
      Records: [
        sqsRecord("msg-a", l1),
        sqsRecord("msg-b", l2),
        sqsRecord("msg-c", l3),
      ],
    });

    // Only retryable failure (msg-b) goes back to the queue
    expect(response.batchItemFailures).toEqual([{ itemIdentifier: "msg-b" }]);
  });
});
