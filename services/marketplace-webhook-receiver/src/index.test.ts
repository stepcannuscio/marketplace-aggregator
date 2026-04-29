import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";

import { createInMemoryListingStore } from "@marketplace/local-store";
import { mockMarketplaceSignatureHeaderName } from "@marketplace/shared";

import {
  createWebhookReceiverHandler,
  createWebhookReceiverLambdaHandler,
  signMockMarketplaceWebhook,
} from "./index.js";

const webhookSecret = "test-secret";

interface TestResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

function createBody(title: string) {
  return {
    title,
    description: `${title} description`,
    price: { amount: 42, currency: "USD" },
    quantity: 3,
  };
}

function createDeterministicStore() {
  let listingId = 1;
  let activityId = 1;

  return createInMemoryListingStore({
    now: () => "2026-01-01T00:00:00.000Z",
    idGenerators: {
      listingId: () => `lst_${listingId++}`,
      activityId: () => `act_${activityId++}`,
    },
  });
}

function normalizeHeaders(headers: Record<string, string> = {}) {
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
  );
}

async function request(
  handler: ReturnType<typeof createWebhookReceiverHandler>,
  options: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    rawBody?: string;
  },
) {
  const requestStream = Readable.from(
    options.rawBody === undefined ? [] : [options.rawBody],
  );
  const response: TestResponse = {
    statusCode: 0,
    headers: {},
    body: "",
  };
  const responseStub = {
    writeHead(statusCode: number, headers: Record<string, string>) {
      response.statusCode = statusCode;
      response.headers = headers;
    },
    end(chunk?: string) {
      response.body = chunk ?? "";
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

  await handler(
    requestStream as unknown as IncomingMessage,
    responseStub as unknown as ServerResponse,
  );

  return response;
}

function jsonBody(response: TestResponse) {
  return JSON.parse(response.body) as unknown;
}

function signedHeaders(rawBody: string, secret = webhookSecret) {
  return {
    "Content-Type": "application/json",
    [mockMarketplaceSignatureHeaderName]: signMockMarketplaceWebhook(
      rawBody,
      secret,
    ),
  };
}

function createHandler() {
  const store = createDeterministicStore();

  return {
    store,
    handler: createWebhookReceiverHandler({
      store,
      webhookSecret,
    }),
  };
}

describe("marketplace webhook receiver", () => {
  it("records valid signed webhooks and mutates the shared store", async () => {
    const { handler, store } = createHandler();
    const created = await store.createListing({
      idempotencyKey: "create-once",
      body: createBody("Desk lamp"),
    });
    const rawBody = JSON.stringify({
      eventId: "evt_sale",
      listingId: created.listing.id,
      occurredAt: "2026-01-02T00:00:00.000Z",
      type: "item_sold",
      quantitySold: 2,
    });

    const response = await request(handler, {
      method: "POST",
      url: "/webhooks/mock-marketplace",
      headers: signedHeaders(rawBody),
      rawBody,
    });

    expect(response.statusCode).toBe(200);
    expect(jsonBody(response)).toEqual({
      received: true,
      duplicate: false,
      eventId: "evt_sale",
    });
    await expect(store.listListings()).resolves.toMatchObject({
      listings: [
        {
          quantity: 1,
          recentActivity: [
            {
              eventId: "evt_sale",
              type: "item_sold",
            },
          ],
        },
      ],
    });
  });

  it("handles equivalent signed webhooks through the Lambda adapter", async () => {
    const store = createDeterministicStore();
    const created = await store.createListing({
      idempotencyKey: "lambda-create-once",
      body: createBody("Lambda lamp"),
    });
    const handler = createWebhookReceiverLambdaHandler({
      store,
      webhookSecret,
    });
    const rawBody = JSON.stringify({
      eventId: "evt_lambda",
      listingId: created.listing.id,
      occurredAt: "2026-01-02T00:00:00.000Z",
      type: "new_comment",
      commentText: "Still available?",
    });

    const response = await handler({
      httpMethod: "POST",
      path: "/webhooks/mock-marketplace",
      headers: signedHeaders(rawBody),
      body: rawBody,
    });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({
      received: true,
      duplicate: false,
      eventId: "evt_lambda",
    });
    await expect(store.listListings()).resolves.toMatchObject({
      listings: [
        {
          recentActivity: [
            {
              eventId: "evt_lambda",
              type: "new_comment",
            },
          ],
        },
      ],
    });
  });

  it("accepts valid signed listing_published webhooks and mutates the shared store", async () => {
    const { handler, store } = createHandler();
    const created = await store.createListing({
      idempotencyKey: "create-once",
      body: createBody("Desk lamp"),
    });
    const rawBody = JSON.stringify({
      eventId: "publish_mock_lst_1",
      listingId: created.listing.id,
      occurredAt: "2026-01-02T00:00:00.000Z",
      type: "listing_published",
      marketplaceListingId: "mock_lst_1",
    });

    const response = await request(handler, {
      method: "POST",
      url: "/webhooks/mock-marketplace",
      headers: signedHeaders(rawBody),
      rawBody,
    });

    expect(response.statusCode).toBe(200);
    expect(jsonBody(response)).toEqual({
      received: true,
      duplicate: false,
      eventId: "publish_mock_lst_1",
    });
    await expect(store.listListings()).resolves.toMatchObject({
      listings: [
        {
          publishState: "PUBLISHED",
          marketplaceListingId: "mock_lst_1",
          recentActivity: [],
        },
      ],
    });
  });

  it("rejects invalid signatures", async () => {
    const { handler } = createHandler();
    const rawBody = JSON.stringify({
      eventId: "evt_bad_signature",
      listingId: "lst_missing",
      occurredAt: "2026-01-02T00:00:00.000Z",
      type: "new_comment",
      commentText: "Is this available?",
    });

    const response = await request(handler, {
      method: "POST",
      url: "/webhooks/mock-marketplace",
      headers: signedHeaders(rawBody, "wrong-secret"),
      rawBody,
    });

    expect(response.statusCode).toBe(401);
    expect(jsonBody(response)).toMatchObject({
      error: {
        code: "invalid_signature",
      },
    });
  });

  it("rejects invalid listing_published webhook signatures", async () => {
    const { handler } = createHandler();
    const rawBody = JSON.stringify({
      eventId: "publish_mock_lst_1",
      listingId: "lst_1",
      occurredAt: "2026-01-02T00:00:00.000Z",
      type: "listing_published",
      marketplaceListingId: "mock_lst_1",
    });

    const response = await request(handler, {
      method: "POST",
      url: "/webhooks/mock-marketplace",
      headers: signedHeaders(rawBody, "wrong-secret"),
      rawBody,
    });

    expect(response.statusCode).toBe(401);
    expect(jsonBody(response)).toMatchObject({
      error: {
        code: "invalid_signature",
      },
    });
  });

  it("reports duplicate webhook events without applying activity twice", async () => {
    const { handler, store } = createHandler();
    const created = await store.createListing({
      idempotencyKey: "create-once",
      body: createBody("Desk lamp"),
    });
    const rawBody = JSON.stringify({
      eventId: "evt_duplicate",
      listingId: created.listing.id,
      occurredAt: "2026-01-02T00:00:00.000Z",
      type: "new_comment",
      commentText: "Is this available?",
    });

    await request(handler, {
      method: "POST",
      url: "/webhooks/mock-marketplace",
      headers: signedHeaders(rawBody),
      rawBody,
    });
    const duplicate = await request(handler, {
      method: "POST",
      url: "/webhooks/mock-marketplace",
      headers: signedHeaders(rawBody),
      rawBody,
    });

    expect(duplicate.statusCode).toBe(200);
    expect(jsonBody(duplicate)).toEqual({
      received: true,
      duplicate: true,
      eventId: "evt_duplicate",
    });
    const listings = await store.listListings();
    expect(listings.listings[0]?.recentActivity).toHaveLength(1);
  });

  it("returns 404 when the listing does not exist", async () => {
    const { handler } = createHandler();
    const rawBody = JSON.stringify({
      eventId: "evt_missing",
      listingId: "lst_missing",
      occurredAt: "2026-01-02T00:00:00.000Z",
      type: "new_comment",
      commentText: "Is this available?",
    });

    const response = await request(handler, {
      method: "POST",
      url: "/webhooks/mock-marketplace",
      headers: signedHeaders(rawBody),
      rawBody,
    });

    expect(response.statusCode).toBe(404);
    expect(jsonBody(response)).toMatchObject({
      error: {
        code: "listing_not_found",
      },
    });
  });
});
