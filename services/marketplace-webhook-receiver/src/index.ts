import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { pathToFileURL, URL } from "node:url";

import {
  createInMemoryListingStore,
  type ListingStore,
} from "@marketplace/local-store";
import {
  MockMarketplaceWebhookPayloadSchema,
  WebhookAcknowledgementSchema,
  mockMarketplaceSignatureHeaderName,
  projectName,
} from "@marketplace/shared";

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

function parsePath(request: IncomingMessage) {
  return new URL(request.url ?? "/", `http://${request.headers.host}`).pathname;
}

function isValidationError(error: unknown) {
  return error instanceof Error && error.name === "ZodError";
}

export function signMockMarketplaceWebhook(rawBody: Buffer | string, secret: string) {
  return `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
}

function verifyWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  secret: string,
) {
  if (!signatureHeader?.startsWith("sha256=")) {
    return false;
  }

  const expected = Buffer.from(
    signMockMarketplaceWebhook(rawBody, secret),
    "utf8",
  );
  const received = Buffer.from(signatureHeader, "utf8");

  return (
    expected.length === received.length && timingSafeEqual(expected, received)
  );
}

export function createWebhookReceiverHandler(options: WebhookReceiverOptions) {
  const webhookSecret = options.webhookSecret ?? defaultWebhookSecret;

  return async function handleRequest(
    request: IncomingMessage,
    response: ServerResponse,
  ) {
    try {
      const method = request.method ?? "GET";
      const path = parsePath(request);

      if (method !== "POST" || path !== "/webhooks/mock-marketplace") {
        sendError(response, 404, "not_found", "Route not found.");
        return;
      }

      const rawBody = await readBody(request);
      const signature = getHeader(request, mockMarketplaceSignatureHeaderName);

      if (!verifyWebhookSignature(rawBody, signature, webhookSecret)) {
        sendError(response, 401, "invalid_signature", "Invalid webhook signature.");
        return;
      }

      const payload = MockMarketplaceWebhookPayloadSchema.parse(
        JSON.parse(rawBody.toString("utf8")) as unknown,
      );
      const result = await options.store.recordWebhookPayload(payload);

      if (result.status === "missing_listing") {
        sendError(response, 404, "listing_not_found", "Listing not found.");
        return;
      }

      sendJson(
        response,
        200,
        WebhookAcknowledgementSchema.parse({
          received: true,
          duplicate: result.status === "duplicate",
          eventId: payload.eventId,
        }),
      );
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
