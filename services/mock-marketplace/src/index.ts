import { createHmac } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { pathToFileURL, URL } from "node:url";

import { buildWebhookPayload } from "@marketplace/local-store";
import {
  MockMarketplaceEventRequestSchema,
  MockMarketplaceEventResponseSchema,
  MockMarketplaceListingRequestSchema,
  MockMarketplaceListingResponseSchema,
  MockMarketplaceWebhookPayloadSchema,
  mockMarketplaceSignatureHeaderName,
  projectName,
  type AcceptedEvent,
  type MockMarketplaceWebhookPayload,
} from "@marketplace/shared";

export const serviceName = "mock-marketplace";

const defaultPort = 4001;
const defaultDemoToken = "demo-token";
const defaultWebhookSecret = "local-webhook-secret";
const defaultWebhookUrl = "http://localhost:4002/webhooks/mock-marketplace";

export interface MockMarketplaceOptions {
  demoToken?: string;
  webhookSecret?: string;
  webhookUrl?: string | URL;
  fetchImpl?: typeof fetch;
  now?: () => string;
}

export interface StartMockMarketplaceOptions extends MockMarketplaceOptions {
  port?: number;
}

interface PublishedListing {
  listingId: string;
  marketplaceListingId: string;
}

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

function parsePath(request: IncomingMessage) {
  return new URL(request.url ?? "/", `http://${request.headers.host}`).pathname;
}

function isAuthorized(request: IncomingMessage, demoToken: string) {
  return getHeader(request, "authorization") === `Bearer ${demoToken}`;
}

function isValidationError(error: unknown) {
  return error instanceof Error && error.name === "ZodError";
}

function marketplaceListingIdFor(listingId: string) {
  return `mock_${listingId}`;
}

function signMockMarketplaceWebhook(rawBody: Buffer | string, secret: string) {
  return `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
}

async function parseResponseBody(response: Response) {
  const text = await response.text();

  if (text.trim().length === 0) {
    return undefined;
  }

  return JSON.parse(text) as unknown;
}

async function deliverSignedWebhook(
  payload: MockMarketplaceWebhookPayload,
  options: {
    fetchImpl: typeof fetch;
    webhookSecret: string;
    webhookUrl: string;
  },
) {
  const rawBody = JSON.stringify(payload);
  const webhookResponse = await options.fetchImpl(options.webhookUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [mockMarketplaceSignatureHeaderName]: signMockMarketplaceWebhook(
        rawBody,
        options.webhookSecret,
      ),
    },
    body: rawBody,
  });
  const webhookBody = await parseResponseBody(webhookResponse);

  return {
    ok: webhookResponse.ok,
    status: webhookResponse.status,
    body: webhookBody,
  };
}

function buildListingPublishedWebhookPayload(
  publishedListing: PublishedListing,
  options: { now: () => string },
): MockMarketplaceWebhookPayload {
  return MockMarketplaceWebhookPayloadSchema.parse({
    eventId: `publish_${publishedListing.marketplaceListingId}`,
    listingId: publishedListing.listingId,
    occurredAt: options.now(),
    type: "listing_published",
    marketplaceListingId: publishedListing.marketplaceListingId,
  });
}

export function createMockMarketplaceHandler(options: MockMarketplaceOptions = {}) {
  const demoToken = options.demoToken ?? defaultDemoToken;
  const webhookSecret = options.webhookSecret ?? defaultWebhookSecret;
  const webhookUrl = (options.webhookUrl ?? defaultWebhookUrl).toString();
  const fetchImpl = options.fetchImpl ?? fetch;
  const getNow = options.now ?? nowIso;
  const listingsByIdempotencyKey = new Map<string, PublishedListing>();

  return async function handleRequest(
    request: IncomingMessage,
    response: ServerResponse,
  ) {
    try {
      const method = request.method ?? "GET";
      const path = parsePath(request);

      if (!isAuthorized(request, demoToken)) {
        sendError(response, 401, "unauthorized", "Invalid demo token.");
        return;
      }

      if (method === "POST" && path === "/mock-marketplace/listings") {
        const idempotencyKey = getHeader(request, "idempotency-key");

        if (!idempotencyKey) {
          sendError(
            response,
            400,
            "missing_idempotency_key",
            "POST /mock-marketplace/listings requires an Idempotency-Key header.",
          );
          return;
        }

        const body = await readJson(request);
        const existingListing = listingsByIdempotencyKey.get(idempotencyKey);

        if (existingListing) {
          const payload = buildListingPublishedWebhookPayload(existingListing, {
            now: getNow,
          });
          const webhookDelivery = await deliverSignedWebhook(payload, {
            fetchImpl,
            webhookSecret,
            webhookUrl,
          });

          if (!webhookDelivery.ok) {
            sendJson(response, webhookDelivery.status, webhookDelivery.body ?? {
              error: {
                code: "webhook_delivery_failed",
                message: "Webhook receiver rejected the event.",
              },
            });
            return;
          }

          sendJson(
            response,
            200,
            MockMarketplaceListingResponseSchema.parse({
              marketplaceListingId: existingListing.marketplaceListingId,
              duplicate: true,
            }),
          );
          return;
        }

        const listingRequest = MockMarketplaceListingRequestSchema.parse(body);
        const publishedListing = {
          listingId: listingRequest.listingId,
          marketplaceListingId: marketplaceListingIdFor(listingRequest.listingId),
        };

        listingsByIdempotencyKey.set(idempotencyKey, publishedListing);
        const payload = buildListingPublishedWebhookPayload(publishedListing, {
          now: getNow,
        });
        const webhookDelivery = await deliverSignedWebhook(payload, {
          fetchImpl,
          webhookSecret,
          webhookUrl,
        });

        if (!webhookDelivery.ok) {
          sendJson(response, webhookDelivery.status, webhookDelivery.body ?? {
            error: {
              code: "webhook_delivery_failed",
              message: "Webhook receiver rejected the event.",
            },
          });
          return;
        }

        sendJson(
          response,
          201,
          MockMarketplaceListingResponseSchema.parse({
            marketplaceListingId: publishedListing.marketplaceListingId,
            duplicate: false,
          }),
        );
        return;
      }

      if (method === "POST" && path === "/mock-marketplace/events") {
        const eventRequest = MockMarketplaceEventRequestSchema.parse(
          await readJson(request),
        );
        const payload = buildWebhookPayload(eventRequest, {
          now: getNow,
        });
        const webhookDelivery = await deliverSignedWebhook(payload, {
          fetchImpl,
          webhookSecret,
          webhookUrl,
        });

        if (!webhookDelivery.ok) {
          sendJson(response, webhookDelivery.status, webhookDelivery.body ?? {
            error: {
              code: "webhook_delivery_failed",
              message: "Webhook receiver rejected the event.",
            },
          });
          return;
        }

        const acceptedEvent: AcceptedEvent = {
          eventId: payload.eventId,
          listingId: payload.listingId,
          type: payload.type,
          acceptedAt: getNow(),
        };

        sendJson(
          response,
          202,
          MockMarketplaceEventResponseSchema.parse({
            acceptedEvent,
          }),
        );
        return;
      }

      sendError(response, 404, "not_found", "Route not found.");
    } catch (error) {
      if (error instanceof SyntaxError) {
        sendError(response, 400, "invalid_json", "Request body must be JSON.");
        return;
      }

      if (isValidationError(error)) {
        sendError(response, 400, "invalid_request", "Request failed validation.");
        return;
      }

      console.error(error);
      sendError(response, 500, "internal_error", "Unexpected server error.");
    }
  };
}

export function createMockMarketplaceServer(options: MockMarketplaceOptions = {}) {
  const handler = createMockMarketplaceHandler(options);

  return createServer((request, response) => {
    void handler(request, response);
  });
}

export function startMockMarketplace(options: StartMockMarketplaceOptions = {}) {
  const port =
    options.port ?? Number.parseInt(process.env.PORT ?? String(defaultPort), 10);
  const server = createMockMarketplaceServer({
    demoToken: options.demoToken ?? process.env.DEMO_TOKEN ?? defaultDemoToken,
    fetchImpl: options.fetchImpl,
    now: options.now,
    webhookSecret:
      options.webhookSecret ??
      process.env.MOCK_MARKETPLACE_WEBHOOK_SECRET ??
      defaultWebhookSecret,
    webhookUrl:
      options.webhookUrl ??
      process.env.MOCK_MARKETPLACE_WEBHOOK_URL ??
      defaultWebhookUrl,
  });

  server.listen(port, () => {
    console.log(
      `${projectName}:${serviceName} listening on http://localhost:${port}`,
    );
  });

  return server;
}

function isMainModule() {
  return (
    process.argv[1] !== undefined &&
    import.meta.url === pathToFileURL(process.argv[1]).href
  );
}

if (isMainModule()) {
  startMockMarketplace();
}
