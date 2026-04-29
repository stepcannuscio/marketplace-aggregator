import { describe, expect, it, vi } from "vitest";
import type { Listing } from "@marketplace/shared";

import {
  publishToMockMarketplace,
  publishListing,
  type MarketplacePublishDelivery,
} from "./publish.js";

function listing(overrides: Partial<Listing> = {}): Listing {
  return {
    id: "lst_123",
    sellerId: "seller_123",
    title: "Desk lamp",
    description: "Adjustable task lamp",
    price: { amount: 42, currency: "USD" },
    quantity: 2,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    publishState: "PENDING",
    recentActivity: [],
    ...overrides,
  };
}

describe("publishListing", () => {
  it("maps successful delivery to a terminal published outcome", async () => {
    const deliver = vi.fn<MarketplacePublishDelivery>().mockResolvedValue({
      status: 201,
      marketplaceListingId: "mock_lst_123",
    });

    await expect(
      publishListing(listing(), { deliver, idempotencyKey: "publish-once" }),
    ).resolves.toEqual({
      kind: "published",
      terminal: true,
      retryable: false,
      duplicate: false,
      listingId: "lst_123",
      marketplaceListingId: "mock_lst_123",
      httpStatus: 201,
    });
    expect(deliver).toHaveBeenCalledWith({
      listing: listing(),
      idempotencyKey: "publish-once",
    });
  });

  it.each([408, 409, 425, 429, 500])(
    "classifies retryable HTTP %s as a retryable failure",
    async (status) => {
      const deliver = vi.fn<MarketplacePublishDelivery>().mockResolvedValue({
        status,
      });

      await expect(publishListing(listing(), { deliver })).resolves.toEqual({
        kind: "retryable_failure",
        terminal: false,
        retryable: true,
        duplicate: false,
        listingId: "lst_123",
        errorCode: "retryable_http_status",
        message: `Publish delivery returned retryable HTTP ${status}.`,
        httpStatus: status,
      });
    },
  );

  it("classifies thrown delivery errors as retryable failures", async () => {
    const deliver = vi
      .fn<MarketplacePublishDelivery>()
      .mockRejectedValue(new Error("connection reset"));

    await expect(publishListing(listing(), { deliver })).resolves.toEqual({
      kind: "retryable_failure",
      terminal: false,
      retryable: true,
      duplicate: false,
      listingId: "lst_123",
      errorCode: "delivery_error",
      message: "connection reset",
    });
  });

  it("classifies non-retryable HTTP statuses as terminal failures", async () => {
    const deliver = vi.fn<MarketplacePublishDelivery>().mockResolvedValue({
      status: 422,
    });

    await expect(publishListing(listing(), { deliver })).resolves.toEqual({
      kind: "failed",
      terminal: true,
      retryable: false,
      duplicate: false,
      listingId: "lst_123",
      errorCode: "non_retryable_http_status",
      message: "Publish delivery returned non-retryable HTTP 422.",
      httpStatus: 422,
    });
  });

  it("treats already-published listings as duplicate-safe terminal outcomes", async () => {
    const deliver = vi.fn<MarketplacePublishDelivery>();

    await expect(
      publishListing(
        listing({
          publishState: "PUBLISHED",
          marketplaceListingId: "mock_lst_123",
        }),
        { deliver },
      ),
    ).resolves.toEqual({
      kind: "published",
      terminal: true,
      retryable: false,
      duplicate: true,
      listingId: "lst_123",
      marketplaceListingId: "mock_lst_123",
    });
    expect(deliver).not.toHaveBeenCalled();
  });
});

describe("publishToMockMarketplace", () => {
  it("posts listing payloads to the mock marketplace listings endpoint by default", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          marketplaceListingId: "mock_lst_123",
          duplicate: false,
        }),
        {
          status: 201,
          headers: {
            "Content-Type": "application/json",
          },
        },
      ),
    );
    const deliver = publishToMockMarketplace({ fetchImpl });

    await expect(
      deliver({
        listing: listing(),
        idempotencyKey: "publish-once",
      }),
    ).resolves.toEqual({
      status: 201,
      marketplaceListingId: "mock_lst_123",
      body: {
        marketplaceListingId: "mock_lst_123",
        duplicate: false,
      },
    });

    expect(fetchImpl).toHaveBeenCalledWith(
      "http://localhost:4001/mock-marketplace/listings",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": "publish-once",
        },
        body: JSON.stringify({
          listingId: "lst_123",
          sellerId: "seller_123",
          title: "Desk lamp",
          description: "Adjustable task lamp",
          price: { amount: 42, currency: "USD" },
          quantity: 2,
        }),
      },
    );
  });
});
