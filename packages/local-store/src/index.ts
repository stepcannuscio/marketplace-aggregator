import {
  activityFromWebhook,
  applyPublishCompletionToListing,
  applyWebhookActivityToListing,
  buildListing,
  buildMockMarketplaceWebhookPayload,
  defaultIdGenerator,
  defaultRecentActivityLimit,
  defaultSellerId,
  hasProcessedWebhookEvent,
  listingForResponse,
  listingsForResponse,
  nowIso,
  type MockMarketplaceWebhookPayload,
  type Listing,
  type ListingActivity,
  type StoreClock,
  type StoreIdGenerator,
} from "@marketplace/shared";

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
      status: "duplicate";
    }
  | {
      status: "missing_listing";
    }
  | {
      status: "activity_recorded";
      listing: Listing;
      activity: ListingActivity;
    }
  | {
      status: "publish_completed";
      listing: Listing;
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

function resolveStoreOptions(options: InMemoryListingStoreOptions = {}) {
  return {
    sellerId: options.sellerId ?? defaultSellerId,
    recentActivityLimit:
      options.recentActivityLimit ?? defaultRecentActivityLimit,
    now: options.now ?? nowIso,
    idGenerators: {
      listingId: options.idGenerators?.listingId ?? defaultIdGenerator("lst"),
      activityId: options.idGenerators?.activityId ?? defaultIdGenerator("act"),
      eventId: options.idGenerators?.eventId ?? defaultIdGenerator("evt"),
    },
  };
}

export {
  activityFromWebhook,
  applyPublishCompletionToListing,
  applyWebhookActivityToListing,
  buildListing,
  buildMockMarketplaceWebhookPayload as buildWebhookPayload,
  listingForResponse,
  listingsForResponse,
};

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
      if (hasProcessedWebhookEvent(processedWebhookEventIds, payload.eventId)) {
        return { status: "duplicate" };
      }

      const storedListing = listingsById.get(payload.listingId);

      if (!storedListing) {
        return { status: "missing_listing" };
      }

      if (payload.type === "listing_published") {
        const listing = applyPublishCompletionToListing(
          storedListing.listing,
          payload,
          { now: resolvedOptions.now },
        );

        listingsById.set(payload.listingId, {
          ...storedListing,
          listing,
        });
        processedWebhookEventIds.add(payload.eventId);

        return {
          status: "publish_completed",
          listing: listingForResponse(listing, {
            recentActivityLimit: resolvedOptions.recentActivityLimit,
          }),
        };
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
        status: "activity_recorded",
        listing: listingForResponse(listing, {
          recentActivityLimit: resolvedOptions.recentActivityLimit,
        }),
        activity,
      };
    },
  };
}
