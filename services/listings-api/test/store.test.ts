import { describe, expect, it } from "vitest";

import { createInMemoryListingStore } from "../src/store.js";

function createBody(title: string, quantity = 3) {
  return {
    title,
    description: `${title} description`,
    price: { amount: 42, currency: "USD" },
    quantity,
  };
}

function createDeterministicStore(
  options: { recentActivityLimit?: number } = {},
) {
  let listingId = 1;
  let activityId = 1;
  let eventId = 1;
  let timestamp = 1;

  return createInMemoryListingStore({
    recentActivityLimit: options.recentActivityLimit,
    now: () => `2026-01-01T00:00:${String(timestamp++).padStart(2, "0")}.000Z`,
    idGenerators: {
      listingId: () => `lst_${listingId++}`,
      activityId: () => `act_${activityId++}`,
      eventId: () => `evt_${eventId++}`,
    },
  });
}

describe("listings-api store compatibility facade", () => {
  it("returns the original listing for repeated idempotency keys", async () => {
    const store = createDeterministicStore();

    const first = await store.createListing({
      idempotencyKey: "create-once",
      body: createBody("Desk lamp"),
    });
    const second = await store.createListing({
      idempotencyKey: "create-once",
      body: createBody("Different title"),
    });

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.listing).toEqual(first.listing);
  });

  it("lists newest listings first", async () => {
    const store = createDeterministicStore();

    await store.createListing({
      idempotencyKey: "first",
      body: createBody("First"),
    });
    await store.createListing({
      idempotencyKey: "second",
      body: createBody("Second"),
    });

    await expect(store.listListings()).resolves.toMatchObject({
      listings: [{ title: "Second" }, { title: "First" }],
    });
  });

  it("records sold activity and clamps remaining quantity at zero", async () => {
    const store = createDeterministicStore();
    const created = await store.createListing({
      idempotencyKey: "sale-listing",
      body: createBody("Desk lamp", 2),
    });

    const result = await store.recordWebhookPayload({
      eventId: "evt_sale",
      listingId: created.listing.id,
      occurredAt: "2026-01-01T00:01:00.000Z",
      type: "item_sold",
      quantitySold: 5,
      buyerUsername: "buyer-one",
    });
    const listings = await store.listListings();

    expect(result).toMatchObject({ duplicate: false });
    expect(listings.listings[0]).toMatchObject({
      quantity: 0,
      recentActivity: [
        {
          eventId: "evt_sale",
          type: "item_sold",
          quantitySold: 5,
          summary: "Sold 5 items",
        },
      ],
    });
  });

  it("ignores duplicate webhook payloads", async () => {
    const store = createDeterministicStore();
    const created = await store.createListing({
      idempotencyKey: "duplicate-webhook",
      body: createBody("Desk lamp", 3),
    });
    const payload = {
      eventId: "evt_duplicate",
      listingId: created.listing.id,
      occurredAt: "2026-01-01T00:01:00.000Z",
      type: "item_sold" as const,
      quantitySold: 1,
    };

    await store.recordWebhookPayload(payload);
    const duplicate = await store.recordWebhookPayload(payload);
    const listings = await store.listListings();

    expect(duplicate).toEqual({ duplicate: true });
    expect(listings.listings[0]?.quantity).toBe(2);
    expect(listings.listings[0]?.recentActivity).toHaveLength(1);
  });

  it("reports missing listings for webhook payloads", async () => {
    const store = createDeterministicStore();

    await expect(
      store.recordWebhookPayload({
        eventId: "evt_missing",
        listingId: "lst_missing",
        occurredAt: "2026-01-01T00:01:00.000Z",
        type: "new_comment",
        commentText: "Is this available?",
      }),
    ).resolves.toEqual({ missingListing: true });
  });

  it("sorts and limits recent activity in listing responses", async () => {
    const store = createDeterministicStore({ recentActivityLimit: 2 });
    const created = await store.createListing({
      idempotencyKey: "activity-limit",
      body: createBody("Desk lamp"),
    });

    await store.recordWebhookPayload({
      eventId: "evt_oldest",
      listingId: created.listing.id,
      occurredAt: "2026-01-01T00:01:00.000Z",
      type: "new_comment",
      commentText: "Oldest",
    });
    await store.recordWebhookPayload({
      eventId: "evt_newest",
      listingId: created.listing.id,
      occurredAt: "2026-01-01T00:03:00.000Z",
      type: "new_comment",
      commentText: "Newest",
    });
    await store.recordWebhookPayload({
      eventId: "evt_middle",
      listingId: created.listing.id,
      occurredAt: "2026-01-01T00:02:00.000Z",
      type: "new_comment",
      commentText: "Middle",
    });

    const listings = await store.listListings();

    expect(
      listings.listings[0]?.recentActivity.map((activity) => activity.eventId),
    ).toEqual(["evt_newest", "evt_middle"]);
  });
});
