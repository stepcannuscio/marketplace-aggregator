import { z } from "zod";

export const projectName = "marketplace-aggregator";
export const mockMarketplaceSignatureHeaderName =
  "x-mock-marketplace-signature";
export const defaultSellerId = "demo-seller";
export const defaultRecentActivityLimit = 10;

export const PublishStateSchema = z.enum(["PENDING", "PUBLISHED", "FAILED"]);

export const MockMarketplaceEventTypeSchema = z.enum([
  "item_sold",
  "new_comment",
]);

export const MockMarketplaceWebhookTypeSchema = z.enum([
  "item_sold",
  "new_comment",
  "listing_published",
]);

export const PriceSchema = z.object({
  amount: z.number().positive(),
  currency: z.string().length(3).default("USD"),
}).strict();

const IsoDateTimeSchema = z.string().datetime({ offset: true });

const ListingActivityBaseSchema = z.object({
  id: z.string().min(1),
  eventId: z.string().min(1),
  listingId: z.string().min(1),
  occurredAt: IsoDateTimeSchema,
  summary: z.string().min(1),
}).strict();

export const ItemSoldActivitySchema = ListingActivityBaseSchema.extend({
  type: z.literal("item_sold"),
  quantitySold: z.number().int().positive(),
  buyerUsername: z.string().min(1).optional(),
}).strict();

export const NewCommentActivitySchema = ListingActivityBaseSchema.extend({
  type: z.literal("new_comment"),
  commentText: z.string().min(1),
  commenterUsername: z.string().min(1).optional(),
}).strict();

export const ListingActivitySchema = z.discriminatedUnion("type", [
  ItemSoldActivitySchema,
  NewCommentActivitySchema,
]);

export const ListingSchema = z.object({
  id: z.string().min(1),
  sellerId: z.string().min(1),
  title: z.string().min(1),
  description: z.string().min(1),
  price: PriceSchema,
  quantity: z.number().int().nonnegative(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  publishState: PublishStateSchema,
  marketplaceListingId: z.string().min(1).optional(),
  recentActivity: z.array(ListingActivitySchema),
}).strict();

export const CreateListingRequestSchema = z.object({
  title: z.string().min(1),
  description: z.string().min(1),
  price: PriceSchema,
  quantity: z.number().int().positive().default(1),
}).strict();

export const MockMarketplaceListingRequestSchema = z.object({
  listingId: z.string().min(1),
  sellerId: z.string().min(1),
  title: z.string().min(1),
  description: z.string().min(1),
  price: PriceSchema,
  quantity: z.number().int().nonnegative(),
}).strict();

const MockMarketplaceEventBaseSchema = z.object({
  listingId: z.string().min(1),
  eventId: z.string().min(1).optional(),
  occurredAt: IsoDateTimeSchema.optional(),
}).strict();

export const MockMarketplaceItemSoldEventRequestSchema =
  MockMarketplaceEventBaseSchema.extend({
    type: z.literal("item_sold"),
    quantitySold: z.number().int().positive().default(1),
    buyerUsername: z.string().min(1).optional(),
  }).strict();

export const MockMarketplaceNewCommentEventRequestSchema =
  MockMarketplaceEventBaseSchema.extend({
    type: z.literal("new_comment"),
    commentText: z.string().min(1),
    commenterUsername: z.string().min(1).optional(),
  }).strict();

export const MockMarketplaceEventRequestSchema = z.discriminatedUnion("type", [
  MockMarketplaceItemSoldEventRequestSchema,
  MockMarketplaceNewCommentEventRequestSchema,
]);

const MockMarketplaceWebhookBaseSchema = z.object({
  eventId: z.string().min(1),
  listingId: z.string().min(1),
  occurredAt: IsoDateTimeSchema,
}).strict();

export const MockMarketplaceItemSoldWebhookPayloadSchema =
  MockMarketplaceWebhookBaseSchema.extend({
    type: z.literal("item_sold"),
    quantitySold: z.number().int().positive(),
    buyerUsername: z.string().min(1).optional(),
  }).strict();

export const MockMarketplaceNewCommentWebhookPayloadSchema =
  MockMarketplaceWebhookBaseSchema.extend({
    type: z.literal("new_comment"),
    commentText: z.string().min(1),
    commenterUsername: z.string().min(1).optional(),
  }).strict();

export const MockMarketplaceListingPublishedWebhookPayloadSchema =
  MockMarketplaceWebhookBaseSchema.extend({
    type: z.literal("listing_published"),
    marketplaceListingId: z.string().min(1),
  }).strict();

export const MockMarketplaceWebhookPayloadSchema = z.discriminatedUnion("type", [
  MockMarketplaceItemSoldWebhookPayloadSchema,
  MockMarketplaceNewCommentWebhookPayloadSchema,
  MockMarketplaceListingPublishedWebhookPayloadSchema,
]);

export const CreateListingResponseSchema = z.object({
  listing: ListingSchema,
}).strict();

export const ListListingsResponseSchema = z.object({
  listings: z.array(ListingSchema),
}).strict();

export const AcceptedEventSchema = z.object({
  eventId: z.string().min(1),
  listingId: z.string().min(1),
  type: MockMarketplaceEventTypeSchema,
  acceptedAt: IsoDateTimeSchema,
}).strict();

export const MockMarketplaceEventResponseSchema = z.object({
  acceptedEvent: AcceptedEventSchema,
}).strict();

export const MockMarketplaceListingResponseSchema = z.object({
  marketplaceListingId: z.string().min(1),
  duplicate: z.boolean(),
}).strict();

export const WebhookAcknowledgementSchema = z.object({
  received: z.literal(true),
  duplicate: z.boolean(),
  eventId: z.string().min(1),
}).strict();

export type StoreClock = () => string;
export type StoreIdGenerator = () => string;
export type PublishState = z.infer<typeof PublishStateSchema>;
export type Price = z.infer<typeof PriceSchema>;
export type ListingActivity = z.infer<typeof ListingActivitySchema>;
export type Listing = z.infer<typeof ListingSchema>;
export type CreateListingRequest = z.infer<typeof CreateListingRequestSchema>;
export type MockMarketplaceListingRequest = z.infer<
  typeof MockMarketplaceListingRequestSchema
>;
export type MockMarketplaceEventRequest = z.infer<
  typeof MockMarketplaceEventRequestSchema
>;
export type MockMarketplaceWebhookPayload = z.infer<
  typeof MockMarketplaceWebhookPayloadSchema
>;
export type CreateListingResponse = z.infer<typeof CreateListingResponseSchema>;
export type ListListingsResponse = z.infer<typeof ListListingsResponseSchema>;
export type AcceptedEvent = z.infer<typeof AcceptedEventSchema>;
export type MockMarketplaceEventResponse = z.infer<
  typeof MockMarketplaceEventResponseSchema
>;
export type MockMarketplaceListingResponse = z.infer<
  typeof MockMarketplaceListingResponseSchema
>;
export type WebhookAcknowledgement = z.infer<
  typeof WebhookAcknowledgementSchema
>;

export type MarketplaceActivityWebhookPayload = Extract<
  MockMarketplaceWebhookPayload,
  { type: "item_sold" | "new_comment" }
>;

export interface CoreHttpRequest {
  method: string;
  path: string;
  headers: Record<string, string | undefined>;
  body?: string;
}

export interface CoreHttpResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export interface ApiGatewayProxyEventLike {
  httpMethod?: string;
  path?: string;
  rawPath?: string;
  headers?: Record<string, string | undefined>;
  body?: string | null;
  isBase64Encoded?: boolean;
  requestContext?: {
    http?: {
      method?: string;
      path?: string;
    };
  };
}

export interface ApiGatewayProxyResultLike {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export function nowIso() {
  return new Date().toISOString();
}

export function defaultIdGenerator(prefix: string) {
  return () => `${prefix}_${globalThis.crypto.randomUUID()}`;
}

export function normalizeHeaders(
  headers: Record<string, string | undefined> = {},
) {
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
  );
}

export function getHeader(
  headers: Record<string, string | undefined>,
  name: string,
) {
  return headers[name.toLowerCase()];
}

export function isAuthorized(
  headers: Record<string, string | undefined>,
  token: string,
) {
  return getHeader(headers, "authorization") === `Bearer ${token}`;
}

export function getIdempotencyKey(
  headers: Record<string, string | undefined>,
) {
  return getHeader(headers, "idempotency-key");
}

export function parseJsonBody(body: string | undefined) {
  if (body === undefined || body.trim().length === 0) {
    return {};
  }

  return JSON.parse(body) as unknown;
}

export function jsonResponse(
  statusCode: number,
  body: unknown,
): CoreHttpResponse {
  return {
    statusCode,
    headers: {
      "content-type": "application/json; charset=utf-8",
    },
    body: JSON.stringify(body),
  };
}

export function errorResponse(
  statusCode: number,
  code: string,
  message: string,
) {
  return jsonResponse(statusCode, {
    error: {
      code,
      message,
    },
  });
}

export function isValidationError(error: unknown) {
  return error instanceof z.ZodError;
}

export function validationErrorResponse() {
  return errorResponse(400, "invalid_request", "Request failed validation.");
}

export function routeErrorResponse(error: unknown) {
  if (error instanceof SyntaxError) {
    return errorResponse(400, "invalid_json", "Request body must be JSON.");
  }

  if (isValidationError(error)) {
    return validationErrorResponse();
  }

  console.error(error);
  return errorResponse(500, "internal_error", "Unexpected server error.");
}

function decodeBase64Utf8(value: string) {
  return new TextDecoder().decode(
    Uint8Array.from(atob(value), (character) => character.charCodeAt(0)),
  );
}

export function apiGatewayEventToCoreRequest(
  event: ApiGatewayProxyEventLike,
): CoreHttpRequest {
  return {
    method:
      event.httpMethod ??
      event.requestContext?.http?.method ??
      "GET",
    path: event.path ?? event.rawPath ?? event.requestContext?.http?.path ?? "/",
    headers: normalizeHeaders(event.headers),
    body:
      event.body === null || event.body === undefined
        ? undefined
        : event.isBase64Encoded
          ? decodeBase64Utf8(event.body)
          : event.body,
  };
}

export function coreResponseToApiGatewayResult(
  response: CoreHttpResponse,
): ApiGatewayProxyResultLike {
  return response;
}

export function sortRecentActivity(
  activity: readonly ListingActivity[],
  limit = defaultRecentActivityLimit,
): ListingActivity[] {
  return [...activity]
    .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt))
    .slice(0, limit);
}

export function listingForResponse(
  listing: Listing,
  options: { recentActivityLimit?: number } = {},
): Listing {
  return ListingSchema.parse({
    ...listing,
    recentActivity: sortRecentActivity(
      listing.recentActivity,
      options.recentActivityLimit,
    ),
  });
}

export function listingsForResponse(
  listings: readonly Listing[],
  options: {
    insertionOrderForListing?: (listingId: string) => number | undefined;
    recentActivityLimit?: number;
  } = {},
): Listing[] {
  return [...listings]
    .sort((left, right) => {
      const createdAtComparison = right.createdAt.localeCompare(left.createdAt);

      if (createdAtComparison !== 0) {
        return createdAtComparison;
      }

      return (
        (options.insertionOrderForListing?.(right.id) ?? 0) -
        (options.insertionOrderForListing?.(left.id) ?? 0)
      );
    })
    .map((listing) =>
      listingForResponse(listing, {
        recentActivityLimit: options.recentActivityLimit,
      }),
    );
}

export function buildListing(
  body: unknown,
  options: {
    sellerId?: string;
    now?: StoreClock;
    listingId?: StoreIdGenerator;
  } = {},
): Listing {
  const request = CreateListingRequestSchema.parse(body);
  const now = options.now ?? nowIso;
  const timestamp = now();

  return ListingSchema.parse({
    id: (options.listingId ?? defaultIdGenerator("lst"))(),
    sellerId: options.sellerId ?? defaultSellerId,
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

export function marketplaceListingIdFor(listingId: string) {
  return `mock_${listingId}`;
}

export function buildMockMarketplaceListingPublishedWebhookPayload(
  publishedListing: {
    listingId: string;
    marketplaceListingId: string;
  },
  options: { now?: StoreClock } = {},
): MockMarketplaceWebhookPayload {
  const now = options.now ?? nowIso;

  return MockMarketplaceWebhookPayloadSchema.parse({
    eventId: `publish_${publishedListing.marketplaceListingId}`,
    listingId: publishedListing.listingId,
    occurredAt: now(),
    type: "listing_published",
    marketplaceListingId: publishedListing.marketplaceListingId,
  });
}

export function buildMockMarketplaceWebhookPayload(
  eventRequest: MockMarketplaceEventRequest,
  options: {
    now?: StoreClock;
    eventId?: StoreIdGenerator;
  } = {},
): MarketplaceActivityWebhookPayload {
  const now = options.now ?? nowIso;
  const basePayload = {
    eventId:
      eventRequest.eventId ?? (options.eventId ?? defaultIdGenerator("evt"))(),
    listingId: eventRequest.listingId,
    occurredAt: eventRequest.occurredAt ?? now(),
  };

  if (eventRequest.type === "item_sold") {
    return MockMarketplaceItemSoldWebhookPayloadSchema.parse({
      ...basePayload,
      type: "item_sold",
      quantitySold: eventRequest.quantitySold,
      buyerUsername: eventRequest.buyerUsername,
    });
  }

  return MockMarketplaceNewCommentWebhookPayloadSchema.parse({
    ...basePayload,
    type: "new_comment",
    commentText: eventRequest.commentText,
    commenterUsername: eventRequest.commenterUsername,
  });
}

export function hasProcessedWebhookEvent(
  processedWebhookEventIds: ReadonlySet<string>,
  eventId: string,
) {
  return processedWebhookEventIds.has(eventId);
}

export function activityFromWebhook(
  payload: MarketplaceActivityWebhookPayload,
  options: { activityId?: StoreIdGenerator } = {},
): ListingActivity {
  const baseActivity = {
    id: (options.activityId ?? defaultIdGenerator("act"))(),
    eventId: payload.eventId,
    listingId: payload.listingId,
    occurredAt: payload.occurredAt,
  };

  if (payload.type === "item_sold") {
    return ListingActivitySchema.parse({
      ...baseActivity,
      type: "item_sold",
      quantitySold: payload.quantitySold,
      buyerUsername: payload.buyerUsername,
      summary: `Sold ${payload.quantitySold} item${
        payload.quantitySold === 1 ? "" : "s"
      }`,
    });
  }

  return ListingActivitySchema.parse({
    ...baseActivity,
    type: "new_comment",
    commentText: payload.commentText,
    commenterUsername: payload.commenterUsername,
    summary: `New comment: ${payload.commentText}`,
  });
}

export function applyWebhookActivityToListing(
  listing: Listing,
  payload: MarketplaceActivityWebhookPayload,
  activity: ListingActivity,
  options: { now?: StoreClock } = {},
): Listing {
  const now = options.now ?? nowIso;

  return ListingSchema.parse({
    ...listing,
    quantity:
      payload.type === "item_sold"
        ? Math.max(0, listing.quantity - payload.quantitySold)
        : listing.quantity,
    updatedAt: now(),
    recentActivity: [activity, ...listing.recentActivity],
  });
}

export function applyPublishCompletionToListing(
  listing: Listing,
  payload: Extract<MockMarketplaceWebhookPayload, { type: "listing_published" }>,
  options: { now?: StoreClock } = {},
): Listing {
  const now = options.now ?? nowIso;

  return ListingSchema.parse({
    ...listing,
    publishState: "PUBLISHED",
    marketplaceListingId: payload.marketplaceListingId,
    updatedAt: now(),
  });
}
