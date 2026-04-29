import {
  CreateListingRequestSchema,
  ListingActivitySchema,
  ListingSchema,
  MockMarketplaceWebhookPayloadSchema,
  type Listing,
  type ListingActivity,
  type MockMarketplaceEventRequest,
  type MockMarketplaceWebhookPayload,
} from "@marketplace/shared";

const defaultSellerId = "demo-seller";
const defaultRecentActivityLimit = 10;

export type StoreClock = () => string;
export type StoreIdGenerator = () => string;

export interface LocalStoreIdGenerators {
  listingId: StoreIdGenerator;
  activityId: StoreIdGenerator;
  eventId: StoreIdGenerator;
}

export interface InMemoryListingStoreOptions {
  sellerId?: string;
  recentActivityLimit?: number;
  now?: StoreClock;
  idGenerators?: Partial<LocalStoreIdGenerators>;
}

export interface CreateListingCommand {
  idempotencyKey: string;
  body: unknown;
}

export interface CreateListingResult {
  listing: Listing;
  created: boolean;
}

export interface ListListingsResult {
  listings: Listing[];
}

export type RecordWebhookPayloadResult =
  | {
      duplicate: true;
      missingListing?: false;
      listing?: Listing;
    }
  | {
      duplicate?: false;
      missingListing: true;
    }
  | {
      duplicate: false;
      missingListing?: false;
      listing: Listing;
      activity: ListingActivity;
    };

export interface ListingStore {
  createListing(command: CreateListingCommand): Promise<CreateListingResult>;
  listListings(): Promise<ListListingsResult>;
  listingExists(listingId: string): Promise<boolean>;
  recordWebhookPayload(
    payload: MockMarketplaceWebhookPayload,
  ): Promise<RecordWebhookPayloadResult>;
}

interface StoredListing {
  listing: Listing;
  insertionOrder: number;
}

function defaultIdGenerator(prefix: string) {
  return () => `${prefix}_${globalThis.crypto.randomUUID()}`;
}

function defaultNow() {
  return new Date().toISOString();
}

function resolveStoreOptions(options: InMemoryListingStoreOptions = {}) {
  return {
    sellerId: options.sellerId ?? defaultSellerId,
    recentActivityLimit:
      options.recentActivityLimit ?? defaultRecentActivityLimit,
    now: options.now ?? defaultNow,
    idGenerators: {
      listingId: options.idGenerators?.listingId ?? defaultIdGenerator("lst"),
      activityId: options.idGenerators?.activityId ?? defaultIdGenerator("act"),
      eventId: options.idGenerators?.eventId ?? defaultIdGenerator("evt"),
    },
  };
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
  const now = options.now ?? defaultNow;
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

export function buildWebhookPayload(
  eventRequest: MockMarketplaceEventRequest,
  options: {
    now?: StoreClock;
    eventId?: StoreIdGenerator;
  } = {},
): MockMarketplaceWebhookPayload {
  const now = options.now ?? defaultNow;
  const basePayload = {
    eventId:
      eventRequest.eventId ?? (options.eventId ?? defaultIdGenerator("evt"))(),
    listingId: eventRequest.listingId,
    occurredAt: eventRequest.occurredAt ?? now(),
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

export function activityFromWebhook(
  payload: MockMarketplaceWebhookPayload,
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
  payload: MockMarketplaceWebhookPayload,
  activity: ListingActivity,
  options: { now?: StoreClock } = {},
): Listing {
  const now = options.now ?? defaultNow;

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

export function createInMemoryListingStore(
  options: InMemoryListingStoreOptions = {},
): ListingStore {
  const resolvedOptions = resolveStoreOptions(options);
  const listingsById = new Map<string, StoredListing>();
  const listingIdsByIdempotencyKey = new Map<string, string>();
  const processedWebhookEventIds = new Set<string>();
  let nextInsertionOrder = 1;

  return {
    async createListing(command) {
      const existingListingId = listingIdsByIdempotencyKey.get(
        command.idempotencyKey,
      );

      if (existingListingId) {
        const existingListing = listingsById.get(existingListingId);

        if (existingListing) {
          return {
            created: false,
            listing: listingForResponse(existingListing.listing, {
              recentActivityLimit: resolvedOptions.recentActivityLimit,
            }),
          };
        }
      }

      const listing = buildListing(command.body, {
        sellerId: resolvedOptions.sellerId,
        now: resolvedOptions.now,
        listingId: resolvedOptions.idGenerators.listingId,
      });

      listingsById.set(listing.id, {
        listing,
        insertionOrder: nextInsertionOrder,
      });
      nextInsertionOrder += 1;
      listingIdsByIdempotencyKey.set(command.idempotencyKey, listing.id);

      return {
        created: true,
        listing: listingForResponse(listing, {
          recentActivityLimit: resolvedOptions.recentActivityLimit,
        }),
      };
    },

    async listListings() {
      const listings = listingsForResponse(
        [...listingsById.values()].map((storedListing) => storedListing.listing),
        {
          insertionOrderForListing: (listingId) =>
            listingsById.get(listingId)?.insertionOrder,
          recentActivityLimit: resolvedOptions.recentActivityLimit,
        },
      );

      return { listings };
    },

    async listingExists(listingId) {
      return listingsById.has(listingId);
    },

    async recordWebhookPayload(payload) {
      if (processedWebhookEventIds.has(payload.eventId)) {
        return { duplicate: true };
      }

      const storedListing = listingsById.get(payload.listingId);

      if (!storedListing) {
        return { missingListing: true };
      }

      const activity = activityFromWebhook(payload, {
        activityId: resolvedOptions.idGenerators.activityId,
      });
      const listing = applyWebhookActivityToListing(
        storedListing.listing,
        payload,
        activity,
        { now: resolvedOptions.now },
      );

      listingsById.set(payload.listingId, {
        ...storedListing,
        listing,
      });
      processedWebhookEventIds.add(payload.eventId);

      return {
        duplicate: false,
        listing: listingForResponse(listing, {
          recentActivityLimit: resolvedOptions.recentActivityLimit,
        }),
        activity,
      };
    },
  };
}
