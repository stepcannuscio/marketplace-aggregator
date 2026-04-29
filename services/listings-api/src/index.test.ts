import { Server, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createInMemoryListingStore,
  createListingsApiHandler,
  createListingsApiLambdaHandler,
  createListingsApiServer,
  serviceName,
  startListingsApi,
} from "./index.js";

const demoToken = "test-token";

interface TestResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

function createBody(title: string, quantity = 3) {
  return {
    title,
    description: `${title} description`,
    price: { amount: 42, currency: "USD" },
    quantity,
  };
}

function normalizeHeaders(headers: Record<string, string> = {}) {
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
  );
}

async function request(
  handler: (request: IncomingMessage, response: ServerResponse) => unknown,
  options: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    body?: unknown;
  },
) {
  const rawBody =
    options.body === undefined ? undefined : JSON.stringify(options.body);
  const requestStream = Readable.from(rawBody === undefined ? [] : [rawBody]);
  const response: TestResponse = {
    statusCode: 0,
    headers: {},
    body: "",
  };
  const responsePromise = new Promise<TestResponse>((resolve) => {
    const responseStub = {
      writeHead(statusCode: number, headers: Record<string, string>) {
        response.statusCode = statusCode;
        response.headers = headers;
      },
      end(chunk?: string) {
        response.body = chunk ?? "";
        resolve(response);
      },
    };

    Object.assign(requestStream, {
      method: options.method,
      url: options.url,
      headers: {
        host: "localhost",
        ...normalizeHeaders(options.headers),
      },
    });

    handler(
      requestStream as unknown as IncomingMessage,
      responseStub as unknown as ServerResponse,
    );
  });

  return responsePromise;
}

function jsonBody(response: TestResponse) {
  return JSON.parse(response.body) as unknown;
}

function createHandler() {
  return createListingsApiHandler({
    demoToken,
    store: createInMemoryListingStore({
      now: () => "2026-01-01T00:00:00.000Z",
      idGenerators: {
        listingId: () => "lst_1",
      },
    }),
  });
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

describe("listings API", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps the public API exports available from index", () => {
    expect(serviceName).toBe("listings-api");
    expect(createInMemoryListingStore).toBeTypeOf("function");
    expect(createListingsApiHandler).toBeTypeOf("function");
    expect(createListingsApiServer).toBeTypeOf("function");
    expect(startListingsApi).toBeTypeOf("function");
  });

  it("creates and lists listings through the supported routes", async () => {
    const handler = createHandler();
    const createResponse = await request(handler, {
      method: "POST",
      url: "/listings",
      headers: {
        Authorization: `Bearer ${demoToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": "create-once",
      },
      body: createBody("Desk lamp"),
    });

    expect(createResponse.statusCode).toBe(201);
    expect(jsonBody(createResponse)).toMatchObject({
      listing: {
        id: "lst_1",
        title: "Desk lamp",
      },
    });

    const listResponse = await request(handler, {
      method: "GET",
      url: "/listings",
      headers: {
        Authorization: `Bearer ${demoToken}`,
      },
    });

    expect(listResponse.statusCode).toBe(200);
    expect(jsonBody(listResponse)).toMatchObject({
      listings: [
        {
          id: "lst_1",
          title: "Desk lamp",
        },
      ],
    });
  });

  it("handles equivalent listing routes through the Lambda adapter", async () => {
    const handler = createListingsApiLambdaHandler({
      demoToken,
      store: createInMemoryListingStore({
        now: () => "2026-01-01T00:00:00.000Z",
        idGenerators: {
          listingId: () => "lst_lambda",
        },
      }),
    });

    const createResponse = await handler({
      httpMethod: "POST",
      path: "/listings",
      headers: {
        Authorization: `Bearer ${demoToken}`,
        "Idempotency-Key": "lambda-create-once",
      },
      body: JSON.stringify(createBody("Lambda lamp")),
    });
    const listResponse = await handler({
      httpMethod: "GET",
      path: "/listings",
      headers: {
        Authorization: `Bearer ${demoToken}`,
      },
    });

    expect(createResponse.statusCode).toBe(201);
    expect(JSON.parse(createResponse.body)).toMatchObject({
      listing: {
        id: "lst_lambda",
        title: "Lambda lamp",
      },
    });
    expect(listResponse.statusCode).toBe(200);
    expect(JSON.parse(listResponse.body)).toMatchObject({
      listings: [
        {
          id: "lst_lambda",
          title: "Lambda lamp",
        },
      ],
    });
  });

  it("returns 404 for former mock marketplace and webhook routes", async () => {
    const handler = createHandler();

    for (const path of [
      "/mock-marketplace/events",
      "/mock-marketplace/listings",
      "/webhooks/mock-marketplace",
    ]) {
      const response = await request(handler, {
        method: "POST",
        url: path,
        headers: {
          Authorization: `Bearer ${demoToken}`,
          "Content-Type": "application/json",
        },
        body: {},
      });

      expect(response.statusCode).toBe(404);
      expect(jsonBody(response)).toMatchObject({
        error: {
          code: "not_found",
        },
      });
    }
  });

  it("wires the server to the listings handler", async () => {
    const server = createListingsApiServer({
      demoToken,
      store: createInMemoryListingStore({
        now: () => "2026-01-01T00:00:00.000Z",
        idGenerators: {
          listingId: () => "lst_server",
        },
      }),
    });
    const listener = server.listeners("request")[0] as (
      request: IncomingMessage,
      response: ServerResponse,
    ) => void;
    const handler = vi.fn(listener);

    server.removeAllListeners("request");
    server.on("request", handler);

    expect(server.listeners("request")).toHaveLength(1);

    const response = await request(
      (requestMessage, responseMessage) => {
        handler(requestMessage, responseMessage);
        return Promise.resolve();
      },
      {
        method: "POST",
        url: "/listings",
        headers: {
          Authorization: `Bearer ${demoToken}`,
          "Content-Type": "application/json",
          "Idempotency-Key": "server-create-once",
        },
        body: createBody("Server lamp"),
      },
    );

    expect(handler).toHaveBeenCalledTimes(1);
    expect(response.statusCode).toBe(201);
    expect(jsonBody(response)).toMatchObject({
      listing: {
        id: "lst_server",
        title: "Server lamp",
      },
    });
  });

  it("starts the HTTP server with supplied options", () => {
    const listenSpy = vi
      .spyOn(Server.prototype, "listen")
      .mockImplementation(function (
        this: Server,
        ...args: Parameters<Server["listen"]>
      ) {
        const callback = args.find(
          (arg): arg is () => void => typeof arg === "function",
        );
        callback?.();

        return this;
      });
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const server = startListingsApi({
      port: 4321,
      demoToken,
      store: createInMemoryListingStore({
        now: () => "2026-01-01T00:00:00.000Z",
        idGenerators: {
          listingId: () => "lst_index",
        },
      }),
    });

    expect(server).toBeInstanceOf(Server);
    expect(listenSpy).toHaveBeenCalledWith(4321, expect.any(Function));
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining("listings-api listening on http://localhost:4321"),
    );
    expect(logSpy).toHaveBeenCalledWith(`Demo token: ${demoToken}`);
  });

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

  it("invokes the post-create callback only for newly created listings", async () => {
    const afterListingCreated = vi.fn();
    const handler = createListingsApiHandler({
      demoToken,
      afterListingCreated,
      store: createInMemoryListingStore({
        now: () => "2026-01-01T00:00:00.000Z",
        idGenerators: {
          listingId: () => "lst_callback",
        },
      }),
    });

    const first = await request(handler, {
      method: "POST",
      url: "/listings",
      headers: {
        Authorization: `Bearer ${demoToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": "create-once",
      },
      body: createBody("Desk lamp"),
    });
    const duplicate = await request(handler, {
      method: "POST",
      url: "/listings",
      headers: {
        Authorization: `Bearer ${demoToken}`,
        "Content-Type": "application/json",
        "Idempotency-Key": "create-once",
      },
      body: createBody("Different title"),
    });

    expect(first.statusCode).toBe(201);
    expect(duplicate.statusCode).toBe(200);
    expect(afterListingCreated).toHaveBeenCalledTimes(1);
    expect(afterListingCreated).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "lst_callback",
        publishState: "PENDING",
      }),
    );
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

    expect(result).toMatchObject({ status: "activity_recorded" });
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

    expect(duplicate).toEqual({ status: "duplicate" });
    expect(listings.listings[0]?.quantity).toBe(2);
    expect(listings.listings[0]?.recentActivity).toHaveLength(1);
  });

  it("records listing_published webhooks without adding activity", async () => {
    const store = createDeterministicStore();
    const created = await store.createListing({
      idempotencyKey: "publish-listing",
      body: createBody("Desk lamp", 3),
    });

    const result = await store.recordWebhookPayload({
      eventId: "publish_mock_lst_1",
      listingId: created.listing.id,
      occurredAt: "2026-01-01T00:01:00.000Z",
      type: "listing_published",
      marketplaceListingId: "mock_lst_1",
    });
    const listings = await store.listListings();

    expect(result).toMatchObject({
      status: "publish_completed",
      listing: {
        publishState: "PUBLISHED",
        marketplaceListingId: "mock_lst_1",
      },
    });
    expect(listings.listings[0]).toMatchObject({
      publishState: "PUBLISHED",
      marketplaceListingId: "mock_lst_1",
      recentActivity: [],
    });
  });

  it("ignores duplicate listing_published webhooks", async () => {
    const store = createDeterministicStore();
    const created = await store.createListing({
      idempotencyKey: "duplicate-publish-webhook",
      body: createBody("Desk lamp", 3),
    });
    const payload = {
      eventId: "publish_mock_lst_1",
      listingId: created.listing.id,
      occurredAt: "2026-01-01T00:01:00.000Z",
      type: "listing_published" as const,
      marketplaceListingId: "mock_lst_1",
    };

    await store.recordWebhookPayload(payload);
    const duplicate = await store.recordWebhookPayload({
      ...payload,
      marketplaceListingId: "mock_lst_changed",
    });
    const listings = await store.listListings();

    expect(duplicate).toEqual({ status: "duplicate" });
    expect(listings.listings[0]).toMatchObject({
      publishState: "PUBLISHED",
      marketplaceListingId: "mock_lst_1",
      recentActivity: [],
    });
  });

  it("reports missing listings for listing_published webhook payloads", async () => {
    const store = createDeterministicStore();

    await expect(
      store.recordWebhookPayload({
        eventId: "publish_mock_missing",
        listingId: "lst_missing",
        occurredAt: "2026-01-01T00:01:00.000Z",
        type: "listing_published",
        marketplaceListingId: "mock_missing",
      }),
    ).resolves.toEqual({ status: "missing_listing" });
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
    ).resolves.toEqual({ status: "missing_listing" });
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
