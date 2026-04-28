import { z } from "zod";

export const projectName = "marketplace-aggregator";

export const PublishStateSchema = z.enum(["PENDING", "PUBLISHED", "FAILED"]);

export const MockEbayEventTypeSchema = z.enum(["item_sold", "new_comment"]);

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

const MockEbayEventBaseSchema = z.object({
  listingId: z.string().min(1),
  eventId: z.string().min(1).optional(),
  occurredAt: IsoDateTimeSchema.optional(),
}).strict();

export const MockEbayItemSoldEventRequestSchema = MockEbayEventBaseSchema.extend({
  type: z.literal("item_sold"),
  quantitySold: z.number().int().positive().default(1),
  buyerUsername: z.string().min(1).optional(),
}).strict();

export const MockEbayNewCommentEventRequestSchema = MockEbayEventBaseSchema.extend({
  type: z.literal("new_comment"),
  commentText: z.string().min(1),
  commenterUsername: z.string().min(1).optional(),
}).strict();

export const MockEbayEventRequestSchema = z.discriminatedUnion("type", [
  MockEbayItemSoldEventRequestSchema,
  MockEbayNewCommentEventRequestSchema,
]);

const MockEbayWebhookBaseSchema = z.object({
  eventId: z.string().min(1),
  listingId: z.string().min(1),
  occurredAt: IsoDateTimeSchema,
}).strict();

export const MockEbayItemSoldWebhookPayloadSchema =
  MockEbayWebhookBaseSchema.extend({
    type: z.literal("item_sold"),
    quantitySold: z.number().int().positive(),
    buyerUsername: z.string().min(1).optional(),
  }).strict();

export const MockEbayNewCommentWebhookPayloadSchema =
  MockEbayWebhookBaseSchema.extend({
    type: z.literal("new_comment"),
    commentText: z.string().min(1),
    commenterUsername: z.string().min(1).optional(),
  }).strict();

export const MockEbayWebhookPayloadSchema = z.discriminatedUnion("type", [
  MockEbayItemSoldWebhookPayloadSchema,
  MockEbayNewCommentWebhookPayloadSchema,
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
  type: MockEbayEventTypeSchema,
  acceptedAt: IsoDateTimeSchema,
}).strict();

export const MockEbayEventResponseSchema = z.object({
  acceptedEvent: AcceptedEventSchema,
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
export type MockEbayEventRequest = z.infer<typeof MockEbayEventRequestSchema>;
export type MockEbayWebhookPayload = z.infer<
  typeof MockEbayWebhookPayloadSchema
>;
export type CreateListingResponse = z.infer<typeof CreateListingResponseSchema>;
export type ListListingsResponse = z.infer<typeof ListListingsResponseSchema>;
export type AcceptedEvent = z.infer<typeof AcceptedEventSchema>;
export type MockEbayEventResponse = z.infer<
  typeof MockEbayEventResponseSchema
>;
export type WebhookAcknowledgement = z.infer<
  typeof WebhookAcknowledgementSchema
>;
