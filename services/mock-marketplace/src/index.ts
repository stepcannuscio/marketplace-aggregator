import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { pathToFileURL, URL } from "node:url";

import {
  apiGatewayEventToCoreRequest,
  buildMockMarketplaceListingPublishedWebhookPayload,
  buildMockMarketplaceWebhookPayload,
  coreResponseToApiGatewayResult,
  errorResponse,
  getIdempotencyKey,
  isAuthorized,
  jsonResponse,
  MockMarketplaceEventRequestSchema,
  MockMarketplaceEventResponseSchema,
  MockMarketplaceListingRequestSchema,
  MockMarketplaceListingResponseSchema,
  mockMarketplaceSignatureHeaderName,
  parseJsonBody,
  projectName,
  routeErrorResponse,
  marketplaceListingIdFor,
  type AcceptedEvent,
  type ApiGatewayProxyEventLike,
  type ApiGatewayProxyResultLike,
  type CoreHttpRequest,
  type CoreHttpResponse,
  type MockMarketplaceWebhookPayload,
} from "@marketplace/shared";
import { signMockMarketplaceWebhook } from "@marketplace/shared/hmac";
import {
  nodeRequestToCoreRequest,
  sendCoreResponse,
} from "@marketplace/shared/http-node";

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

async function deliverPublishWebhookAndRespond(
  publishedListing: PublishedListing,
  options: {
    duplicate: boolean;
    fetchImpl: typeof fetch;
    now: () => string;
    webhookSecret: string;
    webhookUrl: string;
  },
) {
  const payload = buildMockMarketplaceListingPublishedWebhookPayload(
    publishedListing,
    {
      now: options.now,
    },
  );
  const webhookDelivery = await deliverSignedWebhook(payload, {
    fetchImpl: options.fetchImpl,
    webhookSecret: options.webhookSecret,
    webhookUrl: options.webhookUrl,
  });

  if (!webhookDelivery.ok) {
    return jsonResponse(webhookDelivery.status, webhookDelivery.body ?? {
      error: {
        code: "webhook_delivery_failed",
        message: "Webhook receiver rejected the event.",
      },
    });
  }

  return jsonResponse(
    options.duplicate ? 200 : 201,
    MockMarketplaceListingResponseSchema.parse({
      marketplaceListingId: publishedListing.marketplaceListingId,
      duplicate: options.duplicate,
    }),
  );
}

export function createMockMarketplaceCoreHandler(
  options: MockMarketplaceOptions = {},
) {
  const demoToken = options.demoToken ?? defaultDemoToken;
  const webhookSecret = options.webhookSecret ?? defaultWebhookSecret;
  const webhookUrl = (options.webhookUrl ?? defaultWebhookUrl).toString();
  const fetchImpl = options.fetchImpl ?? fetch;
  const getNow = options.now ?? nowIso;
  const listingsByIdempotencyKey = new Map<string, PublishedListing>();

  return async function handleRequest(
    request: CoreHttpRequest,
  ): Promise<CoreHttpResponse> {
    try {
      const method = request.method;
      const path = request.path;

      if (!isAuthorized(request.headers, demoToken)) {
        return errorResponse(401, "unauthorized", "Invalid demo token.");
      }

      if (method === "POST" && path === "/mock-marketplace/listings") {
        const idempotencyKey = getIdempotencyKey(request.headers);

        if (!idempotencyKey) {
          return errorResponse(
            400,
            "missing_idempotency_key",
            "POST /mock-marketplace/listings requires an Idempotency-Key header.",
          );
        }

        const body = parseJsonBody(request.body);
        const existingListing = listingsByIdempotencyKey.get(idempotencyKey);

        if (existingListing) {
          return deliverPublishWebhookAndRespond(existingListing, {
            duplicate: true,
            fetchImpl,
            now: getNow,
            webhookSecret,
            webhookUrl,
          });
        }

        const listingRequest = MockMarketplaceListingRequestSchema.parse(body);
        const publishedListing = {
          listingId: listingRequest.listingId,
          marketplaceListingId: marketplaceListingIdFor(listingRequest.listingId),
        };

        listingsByIdempotencyKey.set(idempotencyKey, publishedListing);
        return deliverPublishWebhookAndRespond(publishedListing, {
          duplicate: false,
          fetchImpl,
          now: getNow,
          webhookSecret,
          webhookUrl,
        });
      }

      if (method === "POST" && path === "/mock-marketplace/events") {
        const eventRequest = MockMarketplaceEventRequestSchema.parse(
          parseJsonBody(request.body),
        );
        const payload = buildMockMarketplaceWebhookPayload(eventRequest, {
          now: getNow,
        });
        const webhookDelivery = await deliverSignedWebhook(payload, {
          fetchImpl,
          webhookSecret,
          webhookUrl,
        });

        if (!webhookDelivery.ok) {
          return jsonResponse(webhookDelivery.status, webhookDelivery.body ?? {
            error: {
              code: "webhook_delivery_failed",
              message: "Webhook receiver rejected the event.",
            },
          });
        }

        const acceptedEvent: AcceptedEvent = {
          eventId: payload.eventId,
          listingId: payload.listingId,
          type: payload.type,
          acceptedAt: getNow(),
        };

        return jsonResponse(
          202,
          MockMarketplaceEventResponseSchema.parse({
            acceptedEvent,
          }),
        );
      }

      return errorResponse(404, "not_found", "Route not found.");
    } catch (error) {
      return routeErrorResponse(error);
    }
  };
}

export function createMockMarketplaceHandler(options: MockMarketplaceOptions = {}) {
  const coreHandler = createMockMarketplaceCoreHandler(options);

  return async function handleNodeRequest(
    request: IncomingMessage,
    response: ServerResponse,
  ) {
    sendCoreResponse(
      response,
      await coreHandler(await nodeRequestToCoreRequest(request)),
    );
  };
}

export function createMockMarketplaceLambdaHandler(
  options: MockMarketplaceOptions = {},
) {
  const coreHandler = createMockMarketplaceCoreHandler(options);

  return async function handleLambdaRequest(
    event: ApiGatewayProxyEventLike,
  ): Promise<ApiGatewayProxyResultLike> {
    return coreResponseToApiGatewayResult(
      await coreHandler(apiGatewayEventToCoreRequest(event)),
    );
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

/**
 * Local/demo placeholder until Phase 2 adds deployed webhook wiring.
 * Real Lambda wiring should prefer createMockMarketplaceLambdaHandler with
 * explicit production dependencies.
 */
export const mockMarketplaceLambdaHandler = createMockMarketplaceLambdaHandler({
  demoToken: process.env.DEMO_TOKEN ?? defaultDemoToken,
  webhookSecret:
    process.env.MOCK_MARKETPLACE_WEBHOOK_SECRET ?? defaultWebhookSecret,
  webhookUrl:
    process.env.MOCK_MARKETPLACE_WEBHOOK_URL ?? defaultWebhookUrl,
});

function isMainModule() {
  return (
    process.argv[1] !== undefined &&
    import.meta.url === pathToFileURL(process.argv[1]).href
  );
}

if (isMainModule()) {
  startMockMarketplace();
}
