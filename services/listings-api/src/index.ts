import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { pathToFileURL, URL } from "node:url";

import {
  CreateListingResponseSchema,
  ListListingsResponseSchema,
  projectName,
  type Listing,
} from "@marketplace/shared";
import {
  createInMemoryListingStore,
  type ListingStore,
} from "@marketplace/local-store";

export { createInMemoryListingStore, type ListingStore } from "@marketplace/local-store";

export const serviceName = "listings-api";

const defaultPort = 4000;
const defaultDemoToken = "demo-token";
const demoSellerId = "demo-seller";
const recentActivityLimit = 10;

export interface ListingsApiOptions {
  store: ListingStore;
  demoToken?: string;
  afterListingCreated?: (listing: Listing) => void | Promise<void>;
}

export interface StartListingsApiOptions {
  port?: number;
  demoToken?: string;
  store?: ListingStore;
  afterListingCreated?: (listing: Listing) => void | Promise<void>;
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

function isAuthorized(request: IncomingMessage, demoToken: string) {
  return getHeader(request, "authorization") === `Bearer ${demoToken}`;
}

function parsePath(request: IncomingMessage) {
  return new URL(request.url ?? "/", `http://${request.headers.host}`).pathname;
}

function isValidationError(error: unknown) {
  return error instanceof Error && error.name === "ZodError";
}

export function createListingsApiHandler(options: ListingsApiOptions) {
  const demoToken = options.demoToken ?? defaultDemoToken;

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

      if (method === "POST" && path === "/listings") {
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
        const result = await options.store.createListing({
          idempotencyKey,
          body,
        });

        sendJson(
          response,
          result.created ? 201 : 200,
          CreateListingResponseSchema.parse({
            listing: result.listing,
          }),
        );

        if (result.created) {
          void (async () => options.afterListingCreated?.(result.listing))().catch(
            (error) => {
              console.error("Listing post-create callback failed.", error);
            },
          );
        }
        return;
      }

      if (method === "GET" && path === "/listings") {
        const result = await options.store.listListings();

        sendJson(
          response,
          200,
          ListListingsResponseSchema.parse({
            listings: result.listings,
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

export function createListingsApiServer(options: ListingsApiOptions) {
  const handler = createListingsApiHandler(options);

  return createServer((request, response) => {
    void handler(request, response);
  });
}

export function startListingsApi(options: StartListingsApiOptions = {}) {
  const port =
    options.port ?? Number.parseInt(process.env.PORT ?? String(defaultPort), 10);
  const demoToken = options.demoToken ?? process.env.DEMO_TOKEN ?? defaultDemoToken;
  const store =
    options.store ??
    createInMemoryListingStore({
      sellerId: demoSellerId,
      recentActivityLimit,
    });
  const server = createListingsApiServer({
    store,
    demoToken,
    afterListingCreated: options.afterListingCreated,
  });

  server.listen(port, () => {
    console.log(
      `${projectName}:${serviceName} listening on http://localhost:${port}`,
    );
    console.log(`Demo token: ${demoToken}`);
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
  startListingsApi();
}
