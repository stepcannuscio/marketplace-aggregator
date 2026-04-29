import { describe, expect, it } from "vitest";

import {
  activityFromWebhook,
  applyPublishCompletionToListing,
  applyWebhookActivityToListing,
  buildListing,
  buildMockMarketplaceListingPublishedWebhookPayload,
  buildMockMarketplaceWebhookPayload,
  hasProcessedWebhookEvent,
  listingForResponse,
  listingsForResponse,
  type Listing,
} from "./index.js";

function listing(overrides: Partial<Listing> = {}): Listing {
  return {
    id: "lst_1",
    sellerId: "seller_1",
    title: "Desk lamp",
    description: "Adjustable task lamp",
    price: { amount: 42, currency: "USD" },
    quantity: 3,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    publishState: "PENDING",
    recentActivity: [],
    ...overrides,
  };
}

describe("shared marketplace helpers", () => {
  it("builds listing and mock marketplace webhook payloads", () => {
    expect(
      buildListing(
        {
          title: "Desk lamp",
          description: "Adjustable task lamp",
          price: { amount: 42, currency: "USD" },
          quantity: 2,
        },
        {
          sellerId: "seller_1",
          now: () => "2026-01-01T00:00:00.000Z",
          listingId: () => "lst_1",
        },
      ),
    ).toMatchObject({
      id: "lst_1",
      sellerId: "seller_1",
      publishState: "PENDING",
    });

    expect(
      buildMockMarketplaceWebhookPayload(
        {
          type: "new_comment",
          listingId: "lst_1",
          commentText: "Still available?",
        },
        {
          now: () => "2026-01-02T00:00:00.000Z",
          eventId: () => "evt_1",
        },
      ),
    ).toEqual({
      eventId: "evt_1",
      listingId: "lst_1",
      occurredAt: "2026-01-02T00:00:00.000Z",
      type: "new_comment",
      commentText: "Still available?",
    });

    expect(
      buildMockMarketplaceListingPublishedWebhookPayload(
        {
          listingId: "lst_1",
          marketplaceListingId: "mock_lst_1",
        },
        { now: () => "2026-01-03T00:00:00.000Z" },
      ),
    ).toMatchObject({
      eventId: "publish_mock_lst_1",
      type: "listing_published",
      marketplaceListingId: "mock_lst_1",
    });
  });

  it("maps activity webhooks and applies listing updates", () => {
    const payload = {
      eventId: "evt_sale",
      listingId: "lst_1",
      occurredAt: "2026-01-02T00:00:00.000Z",
      type: "item_sold" as const,
      quantitySold: 5,
    };
    const activity = activityFromWebhook(payload, {
      activityId: () => "act_1",
    });

    expect(activity).toMatchObject({
      id: "act_1",
      eventId: "evt_sale",
      summary: "Sold 5 items",
    });
    expect(
      applyWebhookActivityToListing(listing({ quantity: 2 }), payload, activity, {
        now: () => "2026-01-02T00:01:00.000Z",
      }),
    ).toMatchObject({
      quantity: 0,
      updatedAt: "2026-01-02T00:01:00.000Z",
      recentActivity: [activity],
    });
  });

  it("applies publish completion without adding activity", () => {
    expect(
      applyPublishCompletionToListing(
        listing(),
        {
          eventId: "publish_mock_lst_1",
          listingId: "lst_1",
          occurredAt: "2026-01-02T00:00:00.000Z",
          type: "listing_published",
          marketplaceListingId: "mock_lst_1",
        },
        { now: () => "2026-01-02T00:01:00.000Z" },
      ),
    ).toMatchObject({
      publishState: "PUBLISHED",
      marketplaceListingId: "mock_lst_1",
      recentActivity: [],
    });
  });

  it("shapes responses with newest listings and bounded recent activity first", () => {
    const first = listing({
      id: "lst_first",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    const second = listing({
      id: "lst_second",
      createdAt: "2026-01-02T00:00:00.000Z",
      recentActivity: [
        {
          id: "act_old",
          eventId: "evt_old",
          listingId: "lst_second",
          occurredAt: "2026-01-02T00:01:00.000Z",
          type: "new_comment",
          commentText: "Old",
          summary: "New comment: Old",
        },
        {
          id: "act_new",
          eventId: "evt_new",
          listingId: "lst_second",
          occurredAt: "2026-01-02T00:03:00.000Z",
          type: "new_comment",
          commentText: "New",
          summary: "New comment: New",
        },
      ],
    });

    expect(listingsForResponse([first, second]).map((item) => item.id)).toEqual([
      "lst_second",
      "lst_first",
    ]);
    expect(
      listingForResponse(second, { recentActivityLimit: 1 }).recentActivity.map(
        (activity) => activity.eventId,
      ),
    ).toEqual(["evt_new"]);
  });

  it("exposes duplicate webhook event checks for store adapters", () => {
    expect(hasProcessedWebhookEvent(new Set(["evt_1"]), "evt_1")).toBe(true);
    expect(hasProcessedWebhookEvent(new Set(["evt_1"]), "evt_2")).toBe(false);
  });
});
