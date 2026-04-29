import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { URL } from "node:url";

import {
  CreateListingRequestSchema,
  CreateListingResponseSchema,
  ListListingsResponseSchema,
  ListingActivitySchema,
  ListingSchema,
  MockMarketplaceEventRequestSchema,
  MockMarketplaceEventResponseSchema,
  MockMarketplaceWebhookPayloadSchema,
  WebhookAcknowledgementSchema,
  mockMarketplaceSignatureHeaderName,
  projectName,
  type AcceptedEvent,
  type Listing,
  type ListingActivity,
  type MockMarketplaceEventRequest,
  type MockMarketplaceWebhookPayload,
} from "@marketplace/shared";

export const serviceName = "listings-api";

const port = Number.parseInt(process.env.PORT ?? "4000", 10);
const demoToken = process.env.DEMO_TOKEN ?? "demo-token";
const webhookSecret =
  process.env.MOCK_MARKETPLACE_WEBHOOK_SECRET ?? "local-webhook-secret";
const demoSellerId = "demo-seller";
const recentActivityLimit = 10;

const listings = new Map<string, Listing>();
const listingInsertionOrderById = new Map<string, number>();
const listingIdsByIdempotencyKey = new Map<string, string>();
const processedWebhookEventIds = new Set<string>();
let nextListingInsertionOrder = 1;

function nowIso() {
  return new Date().toISOString();
}

function sortRecentActivity(activity: ListingActivity[]) {
  return [...activity]
    .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt))
    .slice(0, recentActivityLimit);
}

function listingForResponse(listing: Listing) {
  return ListingSchema.parse({
    ...listing,
    recentActivity: sortRecentActivity(listing.recentActivity),
  });
}

function listingsForResponse() {
  return [...listings.values()]
    .sort((left, right) => {
      const createdAtComparison = right.createdAt.localeCompare(left.createdAt);

      if (createdAtComparison !== 0) {
        return createdAtComparison;
      }

      return (
        (listingInsertionOrderById.get(right.id) ?? 0) -
        (listingInsertionOrderById.get(left.id) ?? 0)
      );
    })
    .map(listingForResponse);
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

function buildListing(body: unknown) {
  const request = CreateListingRequestSchema.parse(body);
  const timestamp = nowIso();

  return ListingSchema.parse({
    id: `lst_${randomUUID()}`,
    sellerId: demoSellerId,
    title: request.title,
    description: request.description,
    price: request.price,
    quantity: request.quantity,
    createdAt: timestamp,
    updatedAt: timestamp,
    publishState: "PENDING",
    recentActivity: [],
  });
}

function buildWebhookPayload(
  eventRequest: MockMarketplaceEventRequest,
): MockMarketplaceWebhookPayload {
  const basePayload = {
    eventId: eventRequest.eventId ?? `evt_${randomUUID()}`,
    listingId: eventRequest.listingId,
    occurredAt: eventRequest.occurredAt ?? nowIso(),
  };

  if (eventRequest.type === "item_sold") {
    return MockMarketplaceWebhookPayloadSchema.parse({
      ...basePayload,
      type: "item_sold",
      quantitySold: eventRequest.quantitySold,
      buyerUsername: eventRequest.buyerUsername,
    });
  }

  return MockMarketplaceWebhookPayloadSchema.parse({
    ...basePayload,
    type: "new_comment",
    commentText: eventRequest.commentText,
    commenterUsername: eventRequest.commenterUsername,
  });
}

function activityFromWebhook(
  payload: MockMarketplaceWebhookPayload,
): ListingActivity {
  const baseActivity = {
    id: `act_${randomUUID()}`,
    eventId: payload.eventId,
    listingId: payload.listingId,
    occurredAt: payload.occurredAt,
  };

  if (payload.type === "item_sold") {
    return {
      ...baseActivity,
      type: "item_sold",
      quantitySold: payload.quantitySold,
      buyerUsername: payload.buyerUsername,
      summary: `Sold ${payload.quantitySold} item${
        payload.quantitySold === 1 ? "" : "s"
      }`,
    };
  }

  return {
    ...baseActivity,
    type: "new_comment",
    commentText: payload.commentText,
    commenterUsername: payload.commenterUsername,
    summary: `New comment: ${payload.commentText}`,
  };
}

function applyWebhookPayload(payload: MockMarketplaceWebhookPayload) {
  if (processedWebhookEventIds.has(payload.eventId)) {
    return { duplicate: true };
  }

  const listing = listings.get(payload.listingId);

  if (!listing) {
    return { missingListing: true };
  }

  const activity = ListingActivitySchema.parse(activityFromWebhook(payload));
  const updatedAt = nowIso();

  listings.set(payload.listingId, {
    ...listing,
    quantity:
      payload.type === "item_sold"
        ? Math.max(0, listing.quantity - payload.quantitySold)
        : listing.quantity,
    updatedAt,
    recentActivity: [activity, ...listing.recentActivity],
  });
  processedWebhookEventIds.add(payload.eventId);

  return { duplicate: false };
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

  const existingListingId = listingIdsByIdempotencyKey.get(idempotencyKey);

  if (existingListingId) {
    const existingListing = listings.get(existingListingId);

    if (existingListing) {
      sendJson(
        response,
        200,
        CreateListingResponseSchema.parse({
          listing: listingForResponse(existingListing),
        }),
      );
      return;
    }
  }

  const body = await readJson(request);
  const listing = buildListing(body);
  listings.set(listing.id, listing);
  listingInsertionOrderById.set(listing.id, nextListingInsertionOrder);
  nextListingInsertionOrder += 1;
  listingIdsByIdempotencyKey.set(idempotencyKey, listing.id);

  sendJson(
    response,
    201,
    CreateListingResponseSchema.parse({
      listing: listingForResponse(listing),
    }),
  );
}

function handleListListings(response: ServerResponse) {
  const responseBody = ListListingsResponseSchema.parse({
    listings: listingsForResponse(),
  });

  sendJson(response, 200, responseBody);
}

async function handleMockMarketplaceEvent(
  request: IncomingMessage,
  response: ServerResponse,
) {
  const body = await readJson(request);
  const eventRequest = MockMarketplaceEventRequestSchema.parse(body);

  if (!listings.has(eventRequest.listingId)) {
    sendError(response, 404, "listing_not_found", "Listing not found.");
    return;
  }

  const payload = buildWebhookPayload(eventRequest);
  applyWebhookPayload(payload);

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
  const result = applyWebhookPayload(payload);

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
      handleListListings(response);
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
