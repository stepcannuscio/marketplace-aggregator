import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { URL } from "node:url";

import {
  CreateListingResponseSchema,
  ListListingsResponseSchema,
  MockMarketplaceEventRequestSchema,
  MockMarketplaceEventResponseSchema,
  MockMarketplaceWebhookPayloadSchema,
  WebhookAcknowledgementSchema,
  mockMarketplaceSignatureHeaderName,
  projectName,
  type AcceptedEvent,
} from "@marketplace/shared";

import { buildWebhookPayload, createInMemoryListingStore } from "./store.js";

export const serviceName = "listings-api";

const port = Number.parseInt(process.env.PORT ?? "4000", 10);
const demoToken = process.env.DEMO_TOKEN ?? "demo-token";
const webhookSecret =
  process.env.MOCK_MARKETPLACE_WEBHOOK_SECRET ?? "local-webhook-secret";
const demoSellerId = "demo-seller";
const recentActivityLimit = 10;
const listingStore = createInMemoryListingStore({
  sellerId: demoSellerId,
  recentActivityLimit,
});

function nowIso() {
  return new Date().toISOString();
}

function getHeader(request: IncomingMessage, name: string) {
  const value = request.headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

function sendJson(response: ServerResponse, statusCode: number, body: unknown) {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(body));
}

function sendError(
  response: ServerResponse,
  statusCode: number,
  code: string,
  message: string,
) {
  sendJson(response, statusCode, {
    error: {
      code,
      message,
    },
  });
}

function readBody(request: IncomingMessage) {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];

    request.on("data", (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });

    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

async function readJson(request: IncomingMessage) {
  const rawBody = await readBody(request);
  const text = rawBody.toString("utf8");

  if (text.trim().length === 0) {
    return {};
  }

  return JSON.parse(text) as unknown;
}

function isAuthorized(request: IncomingMessage) {
  return getHeader(request, "authorization") === `Bearer ${demoToken}`;
}

function verifyWebhookSignature(rawBody: Buffer, signatureHeader?: string) {
  if (!signatureHeader?.startsWith("sha256=")) {
    return false;
  }

  const expectedSignature = `sha256=${createHmac("sha256", webhookSecret)
    .update(rawBody)
    .digest("hex")}`;
  const expected = Buffer.from(expectedSignature, "utf8");
  const received = Buffer.from(signatureHeader, "utf8");

  return (
    expected.length === received.length && timingSafeEqual(expected, received)
  );
}

async function handleCreateListing(
  request: IncomingMessage,
  response: ServerResponse,
) {
  const idempotencyKey = getHeader(request, "idempotency-key");

  if (!idempotencyKey) {
    sendError(
      response,
      400,
      "missing_idempotency_key",
      "POST /listings requires an Idempotency-Key header.",
    );
    return;
  }

  const body = await readJson(request);
  const result = await listingStore.createListing({ idempotencyKey, body });

  sendJson(
    response,
    result.created ? 201 : 200,
    CreateListingResponseSchema.parse({
      listing: result.listing,
    }),
  );
}

async function handleListListings(response: ServerResponse) {
  const result = await listingStore.listListings();
  const responseBody = ListListingsResponseSchema.parse({
    listings: result.listings,
  });

  sendJson(response, 200, responseBody);
}

async function handleMockMarketplaceEvent(
  request: IncomingMessage,
  response: ServerResponse,
) {
  const body = await readJson(request);
  const eventRequest = MockMarketplaceEventRequestSchema.parse(body);

  if (!(await listingStore.listingExists(eventRequest.listingId))) {
    sendError(response, 404, "listing_not_found", "Listing not found.");
    return;
  }

  const payload = buildWebhookPayload(eventRequest);
  await listingStore.recordWebhookPayload(payload);

  const acceptedEvent: AcceptedEvent = {
    eventId: payload.eventId,
    listingId: payload.listingId,
    type: payload.type,
    acceptedAt: nowIso(),
  };

  sendJson(
    response,
    202,
    MockMarketplaceEventResponseSchema.parse({
      acceptedEvent,
    }),
  );
}

async function handleWebhook(
  request: IncomingMessage,
  response: ServerResponse,
) {
  const rawBody = await readBody(request);
  const signature = getHeader(request, mockMarketplaceSignatureHeaderName);

  if (!verifyWebhookSignature(rawBody, signature)) {
    sendError(response, 401, "invalid_signature", "Invalid webhook signature.");
    return;
  }

  const payload = MockMarketplaceWebhookPayloadSchema.parse(
    JSON.parse(rawBody.toString("utf8")) as unknown,
  );
  const result = await listingStore.recordWebhookPayload(payload);

  if (result.missingListing) {
    sendError(response, 404, "listing_not_found", "Listing not found.");
    return;
  }

  sendJson(
    response,
    200,
    WebhookAcknowledgementSchema.parse({
      received: true,
      duplicate: result.duplicate ?? false,
      eventId: payload.eventId,
    }),
  );
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
) {
  try {
    const method = request.method ?? "GET";
    const path = new URL(request.url ?? "/", `http://${request.headers.host}`)
      .pathname;
    const isWebhookRoute =
      method === "POST" && path === "/webhooks/mock-marketplace";

    if (!isWebhookRoute && !isAuthorized(request)) {
      sendError(response, 401, "unauthorized", "Invalid demo token.");
      return;
    }

    if (method === "POST" && path === "/listings") {
      await handleCreateListing(request, response);
      return;
    }

    if (method === "GET" && path === "/listings") {
      await handleListListings(response);
      return;
    }

    if (method === "POST" && path === "/mock-marketplace/events") {
      await handleMockMarketplaceEvent(request, response);
      return;
    }

    if (isWebhookRoute) {
      await handleWebhook(request, response);
      return;
    }

    sendError(response, 404, "not_found", "Route not found.");
  } catch (error) {
    if (error instanceof SyntaxError) {
      sendError(response, 400, "invalid_json", "Request body must be JSON.");
      return;
    }

    if (error instanceof Error && error.name === "ZodError") {
      sendError(response, 400, "invalid_request", "Request failed validation.");
      return;
    }

    console.error(error);
    sendError(response, 500, "internal_error", "Unexpected server error.");
  }
}

const server = createServer((request, response) => {
  void handleRequest(request, response);
});

server.listen(port, () => {
  console.log(
    `${projectName}:${serviceName} listening on http://localhost:${port}`,
  );
  console.log(`Demo token: ${demoToken}`);
});
