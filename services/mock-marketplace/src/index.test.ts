import { createHmac } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";

import { mockMarketplaceSignatureHeaderName } from "@marketplace/shared";

import {
  createMockMarketplaceHandler,
  createMockMarketplaceLambdaHandler,
} from "./index.js";

const demoToken = "test-token";
const webhookSecret = "test-secret";
const webhookUrl = "http://receiver.test/webhooks/mock-marketplace";

interface TestResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

function listingBody() {
  return {
    listingId: "lst_1",
    sellerId: "demo-seller",
    title: "Desk lamp",
    description: "Adjustable task lamp",
    price: { amount: 42, currency: "USD" },
    quantity: 2,
  };
}

function normalizeHeaders(headers: Record<string, string> = {}) {
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
  );
}

async function request(
  handler: ReturnType<typeof createMockMarketplaceHandler>,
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

function authHeaders(extra: Record<string, string> = {}) {
  return {
    Authorization: `Bearer ${demoToken}`,
    "Content-Type": "application/json",
    ...extra,
  };
}

function createHandler(options: { fetchImpl?: typeof fetch } = {}) {
  return createMockMarketplaceHandler({
    demoToken,
    webhookSecret,
    webhookUrl,
    now: () => "2026-01-02T00:00:00.000Z",
    fetchImpl: options.fetchImpl,
  });
}

describe("mock marketplace API", () => {
  it("publishes listings with idempotency and signed publish webhooks", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(
        JSON.stringify({
          received: true,
          duplicate: false,
          eventId: "publish_mock_lst_1",
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );
    const handler = createHandler({ fetchImpl });
    const first = await request(handler, {
      method: "POST",
      url: "/mock-marketplace/listings",
      headers: authHeaders({
        "Idempotency-Key": "publish-once",
      }),
      body: listingBody(),
    });
    const duplicate = await request(handler, {
      method: "POST",
      url: "/mock-marketplace/listings",
      headers: authHeaders({
        "Idempotency-Key": "publish-once",
      }),
      body: {
        ...listingBody(),
        listingId: "lst_other",
      },
    });

    expect(first.statusCode).toBe(201);
    expect(jsonBody(first)).toEqual({
      marketplaceListingId: "mock_lst_1",
      duplicate: false,
    });
    expect(duplicate.statusCode).toBe(200);
    expect(jsonBody(duplicate)).toEqual({
      marketplaceListingId: "mock_lst_1",
      duplicate: true,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    const forwardedBodies = fetchImpl.mock.calls.map((call) => {
      const init = call[1];

      if (typeof init?.body !== "string") {
        throw new Error("Expected forwarded webhook body to be a string.");
      }

      const expectedSignature = `sha256=${createHmac("sha256", webhookSecret)
        .update(init.body)
        .digest("hex")}`;

      expect(call[0]).toBe(webhookUrl);
      expect(init).toMatchObject({
        method: "POST",
        headers: {
          "content-type": "application/json",
          [mockMarketplaceSignatureHeaderName]: expectedSignature,
        },
      });

      return JSON.parse(init.body) as unknown;
    });

    expect(forwardedBodies).toEqual([
      {
        eventId: "publish_mock_lst_1",
        listingId: "lst_1",
        occurredAt: "2026-01-02T00:00:00.000Z",
        type: "listing_published",
        marketplaceListingId: "mock_lst_1",
      },
      {
        eventId: "publish_mock_lst_1",
        listingId: "lst_1",
        occurredAt: "2026-01-02T00:00:00.000Z",
        type: "listing_published",
        marketplaceListingId: "mock_lst_1",
      },
    ]);
  });

  it("requires idempotency keys for listing publishes", async () => {
    const response = await request(createHandler(), {
      method: "POST",
      url: "/mock-marketplace/listings",
      headers: authHeaders(),
      body: listingBody(),
    });

    expect(response.statusCode).toBe(400);
    expect(jsonBody(response)).toMatchObject({
      error: {
        code: "missing_idempotency_key",
      },
    });
  });

  it("forwards mock events as signed webhooks", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          received: true,
          duplicate: false,
          eventId: "evt_1",
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );
    const handler = createHandler({ fetchImpl });

    const response = await request(handler, {
      method: "POST",
      url: "/mock-marketplace/events",
      headers: authHeaders(),
      body: {
        type: "new_comment",
        eventId: "evt_1",
        listingId: "lst_1",
        commentText: "Is pickup available?",
      },
    });

    expect(response.statusCode).toBe(202);
    expect(jsonBody(response)).toEqual({
      acceptedEvent: {
        eventId: "evt_1",
        listingId: "lst_1",
        type: "new_comment",
        acceptedAt: "2026-01-02T00:00:00.000Z",
      },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(webhookUrl);

    const init = fetchImpl.mock.calls[0]?.[1];
    const rawBody = init?.body;

    if (typeof rawBody !== "string") {
      throw new Error("Expected forwarded webhook body to be a string.");
    }

    const expectedSignature = `sha256=${createHmac("sha256", webhookSecret)
      .update(rawBody)
      .digest("hex")}`;

    expect(init).toMatchObject({
      method: "POST",
      headers: {
        "content-type": "application/json",
        [mockMarketplaceSignatureHeaderName]: expectedSignature,
      },
    });
    expect(JSON.parse(rawBody)).toMatchObject({
      eventId: "evt_1",
      listingId: "lst_1",
      occurredAt: "2026-01-02T00:00:00.000Z",
      type: "new_comment",
      commentText: "Is pickup available?",
    });
  });

  it("handles equivalent mock event routes through the Lambda adapter", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          received: true,
          duplicate: false,
          eventId: "evt_lambda",
        }),
        { status: 200 },
      ),
    );
    const handler = createMockMarketplaceLambdaHandler({
      demoToken,
      webhookSecret,
      webhookUrl,
      now: () => "2026-01-02T00:00:00.000Z",
      fetchImpl,
    });

    const response = await handler({
      httpMethod: "POST",
      path: "/mock-marketplace/events",
      headers: {
        Authorization: `Bearer ${demoToken}`,
      },
      body: JSON.stringify({
        type: "item_sold",
        eventId: "evt_lambda",
        listingId: "lst_1",
        quantitySold: 1,
      }),
    });

    expect(response.statusCode).toBe(202);
    expect(JSON.parse(response.body)).toEqual({
      acceptedEvent: {
        eventId: "evt_lambda",
        listingId: "lst_1",
        type: "item_sold",
        acceptedAt: "2026-01-02T00:00:00.000Z",
      },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("relays webhook receiver errors for missing listings", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "listing_not_found",
            message: "Listing not found.",
          },
        }),
        {
          status: 404,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );
    const handler = createHandler({ fetchImpl });

    const response = await request(handler, {
      method: "POST",
      url: "/mock-marketplace/events",
      headers: authHeaders(),
      body: {
        type: "item_sold",
        eventId: "evt_missing",
        listingId: "lst_missing",
        quantitySold: 1,
      },
    });

    expect(response.statusCode).toBe(404);
    expect(jsonBody(response)).toMatchObject({
      error: {
        code: "listing_not_found",
      },
    });
  });

  it("returns 400 for unsupported events", async () => {
    const response = await request(createHandler(), {
      method: "POST",
      url: "/mock-marketplace/events",
      headers: authHeaders(),
      body: {
        type: "price_change_request",
        listingId: "lst_1",
      },
    });

    expect(response.statusCode).toBe(400);
    expect(jsonBody(response)).toMatchObject({
      error: {
        code: "invalid_request",
      },
    });
  });
});
