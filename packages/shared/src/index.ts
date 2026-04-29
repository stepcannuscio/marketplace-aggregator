import { z } from "zod";

export const projectName = "marketplace-aggregator";
export const mockMarketplaceSignatureHeaderName =
  "x-mock-marketplace-signature";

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
