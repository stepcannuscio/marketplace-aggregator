import {
  ConditionalCheckFailedException,
  TransactionCanceledException,
} from "@aws-sdk/client-dynamodb";
import { describe, expect, it, vi } from "vitest";
import type { Listing } from "@marketplace/shared";

import { createDynamoListingStore } from "./index.js";

function makeClient(responses: Record<string, unknown> = {}) {
  return {
    send: vi.fn().mockImplementation((command: { constructor: { name: string } }) => {
      const name = command.constructor.name;
      if (name in responses) {
        const resp = responses[name];
        if (resp instanceof Error) return Promise.reject(resp);
        return Promise.resolve(resp);
      }
      return Promise.resolve({});
    }),
  };
}

function listingFixture(overrides: Partial<Listing> = {}): Listing {
  return {
    id: "lst_1",
    sellerId: "demo-seller",
    title: "Desk lamp",
    description: "A nice lamp",
    price: { amount: 42, currency: "USD" },
    quantity: 3,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    publishState: "PENDING",
    recentActivity: [],
    ...overrides,
  };
}

const tableName = "test-table";

describe("createDynamoListingStore", () => {
  describe("createListing", () => {
    it("creates a new listing when the idempotency key is fresh", async () => {
      const client = makeClient({
        GetCommand: { Item: undefined }, // idempotency key miss
        TransactWriteCommand: {},
      });
      const store = createDynamoListingStore({
        client: client as never,
        tableName,
        now: () => "2026-01-01T00:00:00.000Z",
        idGenerators: { listingId: () => "lst_1" },
      });

      const result = await store.createListing({
        idempotencyKey: "key-1",
        body: {
          title: "Desk lamp",
          description: "A nice lamp",
          price: { amount: 42, currency: "USD" },
          quantity: 3,
        },
      });

      expect(result.created).toBe(true);
      expect(result.listing.id).toBe("lst_1");
      expect(result.listing.publishState).toBe("PENDING");
    });

    it("returns the existing listing when the idempotency key is already known", async () => {
      const existing = {
        PK: "LISTING#lst_1",
        SK: "LISTING",
        ...listingFixture(),
      };
      let callCount = 0;
      const client = {
        send: vi.fn().mockImplementation(() => {
          callCount++;
          if (callCount === 1) {
            // First GetCommand: idempotency key hit
            return Promise.resolve({ Item: { listingId: "lst_1" } });
          }
          // Second GetCommand: listing fetch
          return Promise.resolve({ Item: existing });
        }),
      };

      const store = createDynamoListingStore({
        client: client as never,
        tableName,
      });

      const result = await store.createListing({
        idempotencyKey: "key-1",
        body: {},
      });

      expect(result.created).toBe(false);
      expect(result.listing.id).toBe("lst_1");
      expect(result.listing).not.toHaveProperty("PK");
      expect(result.listing).not.toHaveProperty("SK");
    });

    it("handles a concurrent race by re-reading after TransactionCanceledException", async () => {
      const existing = listingFixture();
      let callCount = 0;
      const cancellation = new TransactionCanceledException({
        message: "Cancelled",
        $metadata: {},
        CancellationReasons: [{ Code: "ConditionalCheckFailed" }],
      });

      const client = {
        send: vi.fn().mockImplementation(() => {
          callCount++;
          if (callCount === 1) return Promise.resolve({ Item: undefined }); // idempotency miss
          if (callCount === 2) return Promise.reject(cancellation); // TransactWrite races
          if (callCount === 3)
            return Promise.resolve({ Item: { listingId: "lst_1" } }); // retry idempotency
          return Promise.resolve({ Item: existing }); // retry listing
        }),
      };

      const store = createDynamoListingStore({
        client: client as never,
        tableName,
        now: () => "2026-01-01T00:00:00.000Z",
        idGenerators: { listingId: () => "lst_1" },
      });

      const result = await store.createListing({
        idempotencyKey: "key-race",
        body: {
          title: "Desk lamp",
          description: "A nice lamp",
          price: { amount: 42, currency: "USD" },
          quantity: 3,
        },
      });

      expect(result.created).toBe(false);
      expect(result.listing.id).toBe("lst_1");
    });

    it("re-throws unexpected errors from TransactWriteItems", async () => {
      const client = {
        send: vi.fn().mockImplementation(() => {
          if (client.send.mock.calls.length === 1)
            return Promise.resolve({ Item: undefined });
          return Promise.reject(new Error("DynamoDB unavailable"));
        }),
      };

      const store = createDynamoListingStore({
        client: client as never,
        tableName,
        now: () => "2026-01-01T00:00:00.000Z",
        idGenerators: { listingId: () => "lst_1" },
      });

      await expect(
        store.createListing({
          idempotencyKey: "key-err",
          body: {
            title: "Desk lamp",
            description: "A nice lamp",
            price: { amount: 42, currency: "USD" },
            quantity: 3,
          },
        }),
      ).rejects.toThrow("DynamoDB unavailable");
    });
  });

  describe("listListings", () => {
    it("returns listings sorted newest-first", async () => {
      const older = listingFixture({
        id: "lst_old",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      });
      const newer = listingFixture({
        id: "lst_new",
        createdAt: "2026-02-01T00:00:00.000Z",
        updatedAt: "2026-02-01T00:00:00.000Z",
      });
      const client = makeClient({
        ScanCommand: {
          Items: [
            { PK: "LISTING#lst_old", SK: "LISTING", ...older },
            { PK: "LISTING#lst_new", SK: "LISTING", ...newer },
          ],
        },
      });

      const store = createDynamoListingStore({
        client: client as never,
        tableName,
      });

      const result = await store.listListings();

      expect(result.listings[0].id).toBe("lst_new");
      expect(result.listings[1].id).toBe("lst_old");
      expect(result.listings[0]).not.toHaveProperty("PK");
      expect(result.listings[0]).not.toHaveProperty("SK");
    });

    it("returns an empty list when the table has no listings", async () => {
      const client = makeClient({ ScanCommand: { Items: [] } });
      const store = createDynamoListingStore({
        client: client as never,
        tableName,
      });

      const result = await store.listListings();
      expect(result.listings).toEqual([]);
    });
  });

  describe("listingExists", () => {
    it("returns true when the listing item exists", async () => {
      const client = makeClient({ GetCommand: { Item: listingFixture() } });
      const store = createDynamoListingStore({
        client: client as never,
        tableName,
      });

      await expect(store.listingExists("lst_1")).resolves.toBe(true);
    });

    it("returns false when the listing item does not exist", async () => {
      const client = makeClient({ GetCommand: { Item: undefined } });
      const store = createDynamoListingStore({
        client: client as never,
        tableName,
      });

      await expect(store.listingExists("lst_missing")).resolves.toBe(false);
    });
  });

  describe("recordWebhookPayload", () => {
    it("returns duplicate when the event has already been processed", async () => {
      const client = {
        send: vi.fn().mockRejectedValue(
          new ConditionalCheckFailedException({
            message: "Condition failed",
            $metadata: {},
          }),
        ),
      };
      const store = createDynamoListingStore({
        client: client as never,
        tableName,
      });

      const result = await store.recordWebhookPayload({
        eventId: "evt_1",
        listingId: "lst_1",
        occurredAt: "2026-01-01T00:00:00.000Z",
        type: "item_sold",
        quantitySold: 1,
      });

      expect(result.status).toBe("duplicate");
    });

    it("returns missing_listing when the listing does not exist", async () => {
      let callCount = 0;
      const client = {
        send: vi.fn().mockImplementation(() => {
          callCount++;
          if (callCount === 1) return Promise.resolve({}); // PutCommand dedup succeeds
          return Promise.resolve({ Item: undefined }); // GetCommand listing miss
        }),
      };
      const store = createDynamoListingStore({
        client: client as never,
        tableName,
      });

      const result = await store.recordWebhookPayload({
        eventId: "evt_2",
        listingId: "lst_missing",
        occurredAt: "2026-01-01T00:00:00.000Z",
        type: "item_sold",
        quantitySold: 1,
      });

      expect(result.status).toBe("missing_listing");
    });

    it("records an item_sold activity and returns activity_recorded", async () => {
      const existing = listingFixture({ quantity: 3 });
      let callCount = 0;
      const client = {
        send: vi.fn().mockImplementation(() => {
          callCount++;
          if (callCount === 1) return Promise.resolve({}); // PutCommand dedup
          if (callCount === 2) return Promise.resolve({ Item: existing }); // GetCommand listing
          return Promise.resolve({}); // PutCommand updated listing
        }),
      };
      const store = createDynamoListingStore({
        client: client as never,
        tableName,
        now: () => "2026-01-02T00:00:00.000Z",
        idGenerators: { activityId: () => "act_1" },
      });

      const result = await store.recordWebhookPayload({
        eventId: "evt_3",
        listingId: "lst_1",
        occurredAt: "2026-01-02T00:00:00.000Z",
        type: "item_sold",
        quantitySold: 1,
      });

      expect(result.status).toBe("activity_recorded");
      if (result.status === "activity_recorded") {
        expect(result.listing.quantity).toBe(2);
        expect(result.activity.type).toBe("item_sold");
        expect(result.listing.recentActivity).toHaveLength(1);
      }
    });

    it("records a new_comment activity and returns activity_recorded", async () => {
      const existing = listingFixture();
      let callCount = 0;
      const client = {
        send: vi.fn().mockImplementation(() => {
          callCount++;
          if (callCount === 1) return Promise.resolve({});
          if (callCount === 2) return Promise.resolve({ Item: existing });
          return Promise.resolve({});
        }),
      };
      const store = createDynamoListingStore({
        client: client as never,
        tableName,
        now: () => "2026-01-02T00:00:00.000Z",
        idGenerators: { activityId: () => "act_2" },
      });

      const result = await store.recordWebhookPayload({
        eventId: "evt_4",
        listingId: "lst_1",
        occurredAt: "2026-01-02T00:00:00.000Z",
        type: "new_comment",
        commentText: "Great lamp!",
      });

      expect(result.status).toBe("activity_recorded");
      if (result.status === "activity_recorded") {
        expect(result.activity.type).toBe("new_comment");
      }
    });

    it("marks the listing as published and returns publish_completed", async () => {
      const existing = listingFixture({ publishState: "PENDING" });
      let callCount = 0;
      const client = {
        send: vi.fn().mockImplementation(() => {
          callCount++;
          if (callCount === 1) return Promise.resolve({});
          if (callCount === 2) return Promise.resolve({ Item: existing });
          return Promise.resolve({});
        }),
      };
      const store = createDynamoListingStore({
        client: client as never,
        tableName,
        now: () => "2026-01-02T00:00:00.000Z",
      });

      const result = await store.recordWebhookPayload({
        eventId: "evt_5",
        listingId: "lst_1",
        occurredAt: "2026-01-02T00:00:00.000Z",
        type: "listing_published",
        marketplaceListingId: "mock_lst_1",
      });

      expect(result.status).toBe("publish_completed");
      if (result.status === "publish_completed") {
        expect(result.listing.publishState).toBe("PUBLISHED");
        expect(result.listing.marketplaceListingId).toBe("mock_lst_1");
      }
    });
  });
});
