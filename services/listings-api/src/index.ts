import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { SQSClient } from "@aws-sdk/client-sqs";
import {
  apiGatewayEventToCoreRequest,
  coreResponseToApiGatewayResult,
  CreateListingResponseSchema,
  errorResponse,
  getIdempotencyKey,
  isAuthorized,
  jsonResponse,
  ListListingsResponseSchema,
  parseJsonBody,
  projectName,
  routeErrorResponse,
  type ApiGatewayProxyEventLike,
  type ApiGatewayProxyResultLike,
  type CoreHttpRequest,
  type CoreHttpResponse,
  type Listing,
} from "@marketplace/shared";
import {
  nodeRequestToCoreRequest,
  sendCoreResponse,
} from "@marketplace/shared/http-node";
import {
  createInMemoryListingStore,
  type ListingStore,
} from "@marketplace/local-store";
import { createDynamoListingStore } from "@marketplace/dynamo-store";
import { createSqsAfterListingCreated } from "./sqs.js";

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

export function createListingsApiCoreHandler(options: ListingsApiOptions) {
  const demoToken = options.demoToken ?? defaultDemoToken;

  return async function handleRequest(
    request: CoreHttpRequest,
  ): Promise<CoreHttpResponse> {
    try {
      const method = request.method;
      const path = request.path;

      if (!isAuthorized(request.headers, demoToken)) {
        return errorResponse(401, "unauthorized", "Invalid demo token.");
      }

      if (method === "POST" && path === "/listings") {
        const idempotencyKey = getIdempotencyKey(request.headers);

        if (!idempotencyKey) {
          return errorResponse(
            400,
            "missing_idempotency_key",
            "POST /listings requires an Idempotency-Key header.",
          );
        }

        const body = parseJsonBody(request.body);
        const result = await options.store.createListing({
          idempotencyKey,
          body,
        });

        const apiResponse = jsonResponse(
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
        return apiResponse;
      }

      if (method === "GET" && path === "/listings") {
        const result = await options.store.listListings();

        return jsonResponse(
          200,
          ListListingsResponseSchema.parse({
            listings: result.listings,
          }),
        );
      }

      return errorResponse(404, "not_found", "Route not found.");
    } catch (error) {
      return routeErrorResponse(error);
    }
  };
}

export function createListingsApiHandler(options: ListingsApiOptions) {
  const coreHandler = createListingsApiCoreHandler(options);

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

export function createListingsApiLambdaHandler(options: ListingsApiOptions) {
  const coreHandler = createListingsApiCoreHandler(options);

  return async function handleLambdaRequest(
    event: ApiGatewayProxyEventLike,
  ): Promise<ApiGatewayProxyResultLike> {
    return coreResponseToApiGatewayResult(
      await coreHandler(apiGatewayEventToCoreRequest(event)),
    );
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

export const listingsApiLambdaHandler = createListingsApiLambdaHandler({
  demoToken: process.env.DEMO_TOKEN ?? defaultDemoToken,
  store: createDynamoListingStore({
    client: DynamoDBDocumentClient.from(new DynamoDBClient({})),
    tableName: process.env.LISTINGS_TABLE_NAME ?? "listings",
    sellerId: demoSellerId,
    recentActivityLimit,
  }),
  afterListingCreated: createSqsAfterListingCreated({
    client: new SQSClient({}),
    queueUrl: process.env.PUBLISH_QUEUE_URL ?? "",
  }),
});

function isMainModule() {
  return (
    process.argv[1] !== undefined &&
    import.meta.url === pathToFileURL(process.argv[1]).href
  );
}

if (isMainModule()) {
  startListingsApi();
}
