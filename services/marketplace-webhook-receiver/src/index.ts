import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import {
  createInMemoryListingStore,
  type ListingStore,
} from "@marketplace/local-store";
import { createDynamoListingStore } from "@marketplace/dynamo-store";
import {
  apiGatewayEventToCoreRequest,
  coreResponseToApiGatewayResult,
  errorResponse,
  getHeader,
  jsonResponse,
  MockMarketplaceWebhookPayloadSchema,
  mockMarketplaceSignatureHeaderName,
  parseJsonBody,
  projectName,
  routeErrorResponse,
  WebhookAcknowledgementSchema,
  type ApiGatewayProxyEventLike,
  type ApiGatewayProxyResultLike,
  type CoreHttpRequest,
  type CoreHttpResponse,
} from "@marketplace/shared";
import { verifyMockMarketplaceWebhookSignature } from "@marketplace/shared/hmac";
import {
  nodeRequestToCoreRequest,
  sendCoreResponse,
} from "@marketplace/shared/http-node";

export { signMockMarketplaceWebhook } from "@marketplace/shared/hmac";

export const serviceName = "marketplace-webhook-receiver";

const defaultPort = 4002;
const defaultWebhookSecret = "local-webhook-secret";

export interface WebhookReceiverOptions {
  store: ListingStore;
  webhookSecret?: string;
}

export interface StartWebhookReceiverOptions extends WebhookReceiverOptions {
  port?: number;
}

export function createWebhookReceiverCoreHandler(options: WebhookReceiverOptions) {
  const webhookSecret = options.webhookSecret ?? defaultWebhookSecret;

  return async function handleRequest(
    request: CoreHttpRequest,
  ): Promise<CoreHttpResponse> {
    try {
      const method = request.method;
      const path = request.path;

      if (method !== "POST" || path !== "/webhooks/mock-marketplace") {
        return errorResponse(404, "not_found", "Route not found.");
      }

      const rawBody = request.body ?? "";
      const signature = getHeader(
        request.headers,
        mockMarketplaceSignatureHeaderName,
      );

      if (
        !verifyMockMarketplaceWebhookSignature(rawBody, signature, webhookSecret)
      ) {
        return errorResponse(
          401,
          "invalid_signature",
          "Invalid webhook signature.",
        );
      }

      const payload = MockMarketplaceWebhookPayloadSchema.parse(
        parseJsonBody(rawBody),
      );
      const result = await options.store.recordWebhookPayload(payload);

      if (result.status === "missing_listing") {
        return errorResponse(404, "listing_not_found", "Listing not found.");
      }

      return jsonResponse(
        200,
        WebhookAcknowledgementSchema.parse({
          received: true,
          duplicate: result.status === "duplicate",
          eventId: payload.eventId,
        }),
      );
    } catch (error) {
      return routeErrorResponse(error);
    }
  };
}

export function createWebhookReceiverHandler(options: WebhookReceiverOptions) {
  const coreHandler = createWebhookReceiverCoreHandler(options);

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

export function createWebhookReceiverLambdaHandler(
  options: WebhookReceiverOptions,
) {
  const coreHandler = createWebhookReceiverCoreHandler(options);

  return async function handleLambdaRequest(
    event: ApiGatewayProxyEventLike,
  ): Promise<ApiGatewayProxyResultLike> {
    return coreResponseToApiGatewayResult(
      await coreHandler(apiGatewayEventToCoreRequest(event)),
    );
  };
}

export function createWebhookReceiverServer(options: WebhookReceiverOptions) {
  const handler = createWebhookReceiverHandler(options);

  return createServer((request, response) => {
    void handler(request, response);
  });
}

export function startWebhookReceiver(options: StartWebhookReceiverOptions) {
  const port =
    options.port ?? Number.parseInt(process.env.PORT ?? String(defaultPort), 10);
  const server = createWebhookReceiverServer({
    store: options.store,
    webhookSecret:
      options.webhookSecret ??
      process.env.MOCK_MARKETPLACE_WEBHOOK_SECRET ??
      defaultWebhookSecret,
  });

  server.listen(port, () => {
    console.log(
      `${projectName}:${serviceName} listening on http://localhost:${port}`,
    );
  });

  return server;
}

export const webhookReceiverLambdaHandler = createWebhookReceiverLambdaHandler({
  store: createDynamoListingStore({
    client: DynamoDBDocumentClient.from(new DynamoDBClient({})),
    tableName: process.env.LISTINGS_TABLE_NAME ?? "listings",
  }),
  webhookSecret:
    process.env.MOCK_MARKETPLACE_WEBHOOK_SECRET ?? defaultWebhookSecret,
});

function isMainModule() {
  return (
    process.argv[1] !== undefined &&
    import.meta.url === pathToFileURL(process.argv[1]).href
  );
}

if (isMainModule()) {
  startWebhookReceiver({
    store: createInMemoryListingStore(),
  });
}
