import {
  ConditionalCheckFailedException,
  TransactionCanceledException,
} from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  ScanCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";

import {
  activityFromWebhook,
  applyPublishCompletionToListing,
  applyWebhookActivityToListing,
  buildListing,
  defaultIdGenerator,
  defaultRecentActivityLimit,
  defaultSellerId,
  listingForResponse,
  listingsForResponse,
  ListingSchema,
  nowIso,
  type Listing,
  type ListingActivity,
  type MockMarketplaceWebhookPayload,
  type StoreClock,
  type StoreIdGenerator,
} from "@marketplace/shared";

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
  | { status: "duplicate" }
  | { status: "missing_listing" }
  | { status: "activity_recorded"; listing: Listing; activity: ListingActivity }
  | { status: "publish_completed"; listing: Listing };

export interface ListingStore {
  createListing(command: CreateListingCommand): Promise<CreateListingResult>;
  listListings(): Promise<ListListingsResult>;
  listingExists(listingId: string): Promise<boolean>;
  recordWebhookPayload(
    payload: MockMarketplaceWebhookPayload,
  ): Promise<RecordWebhookPayloadResult>;
}

export interface DynamoListingStoreOptions {
  client: DynamoDBDocumentClient;
  tableName: string;
  sellerId?: string;
  recentActivityLimit?: number;
  now?: StoreClock;
  idGenerators?: {
    listingId?: StoreIdGenerator;
    activityId?: StoreIdGenerator;
  };
}

function pk(entity: string, id: string) {
  return `${entity}#${id}`;
}

function listingFromItem(item: Record<string, unknown>) {
  const { PK: _pk, SK: _sk, ...listing } = item;
  return ListingSchema.parse(listing);
}

function optionalListingFromItem(item: Record<string, unknown> | undefined) {
  return item ? listingFromItem(item) : undefined;
}

export function createDynamoListingStore(
  options: DynamoListingStoreOptions,
): ListingStore {
  const { client, tableName } = options;
  const sellerId = options.sellerId ?? defaultSellerId;
  const recentActivityLimit =
    options.recentActivityLimit ?? defaultRecentActivityLimit;
  const now = options.now ?? nowIso;
  const listingIdGenerator =
    options.idGenerators?.listingId ?? defaultIdGenerator("lst");
  const activityIdGenerator =
    options.idGenerators?.activityId ?? defaultIdGenerator("act");

  async function getListing(listingId: string): Promise<Listing | undefined> {
    const result = await client.send(
      new GetCommand({
        TableName: tableName,
        Key: { PK: pk("LISTING", listingId), SK: "LISTING" },
      }),
    );
    return optionalListingFromItem(result.Item);
  }

  return {
    async createListing(command) {
      // Check idempotency key first (avoids writing on duplicate requests)
      const idempotencyResult = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: {
            PK: pk("IDEMPOTENCY", command.idempotencyKey),
            SK: "IDEMPOTENCY",
          },
        }),
      );

      if (idempotencyResult.Item) {
        const existingListingId = idempotencyResult.Item.listingId as string;
        const existingListing = await getListing(existingListingId);

        if (existingListing) {
          return {
            created: false,
            listing: listingForResponse(existingListing, { recentActivityLimit }),
          };
        }
      }

      const listing = buildListing(command.body, {
        sellerId,
        now,
        listingId: listingIdGenerator,
      });

      try {
        await client.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Put: {
                  TableName: tableName,
                  Item: {
                    PK: pk("IDEMPOTENCY", command.idempotencyKey),
                    SK: "IDEMPOTENCY",
                    listingId: listing.id,
                  },
                  ConditionExpression: "attribute_not_exists(PK)",
                },
              },
              {
                Put: {
                  TableName: tableName,
                  Item: { PK: pk("LISTING", listing.id), SK: "LISTING", ...listing },
                },
              },
            ],
          }),
        );
      } catch (error) {
        if (
          error instanceof TransactionCanceledException &&
          error.CancellationReasons?.[0]?.Code === "ConditionalCheckFailed"
        ) {
          // Lost a race to a concurrent request with the same idempotency key
          const retryIdempotency = await client.send(
            new GetCommand({
              TableName: tableName,
              Key: {
                PK: pk("IDEMPOTENCY", command.idempotencyKey),
                SK: "IDEMPOTENCY",
              },
            }),
          );
          const existingListingId = retryIdempotency.Item?.listingId as
            | string
            | undefined;

          if (existingListingId) {
            const existingListing = await getListing(existingListingId);

            if (existingListing) {
              return {
                created: false,
                listing: listingForResponse(existingListing, {
                  recentActivityLimit,
                }),
              };
            }
          }
        }
        throw error;
      }

      return {
        created: true,
        listing: listingForResponse(listing, { recentActivityLimit }),
      };
    },

    async listListings() {
      const result = await client.send(
        new ScanCommand({
          TableName: tableName,
          FilterExpression: "SK = :sk",
          ExpressionAttributeValues: { ":sk": "LISTING" },
        }),
      );

      const listings = (result.Items ?? []).map((item) =>
        listingFromItem(item),
      );
      return {
        listings: listingsForResponse(listings, { recentActivityLimit }),
      };
    },

    async listingExists(listingId) {
      const result = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: { PK: pk("LISTING", listingId), SK: "LISTING" },
        }),
      );
      return result.Item !== undefined;
    },

    async recordWebhookPayload(payload) {
      try {
        await client.send(
          new PutCommand({
            TableName: tableName,
            Item: {
              PK: pk("WEBHOOK_EVENT", payload.eventId),
              SK: "WEBHOOK_EVENT",
            },
            ConditionExpression: "attribute_not_exists(PK)",
          }),
        );
      } catch (error) {
        if (error instanceof ConditionalCheckFailedException) {
          return { status: "duplicate" };
        }
        throw error;
      }

      const existingListing = await getListing(payload.listingId);

      if (!existingListing) {
        return { status: "missing_listing" };
      }

      if (payload.type === "listing_published") {
        const updated = applyPublishCompletionToListing(
          existingListing,
          payload,
          { now },
        );
        await client.send(
          new PutCommand({
            TableName: tableName,
            Item: { PK: pk("LISTING", updated.id), SK: "LISTING", ...updated },
          }),
        );
        return {
          status: "publish_completed",
          listing: listingForResponse(updated, { recentActivityLimit }),
        };
      }

      const activity = activityFromWebhook(payload, {
        activityId: activityIdGenerator,
      });
      const updated = applyWebhookActivityToListing(
        existingListing,
        payload,
        activity,
        { now },
      );
      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: { PK: pk("LISTING", updated.id), SK: "LISTING", ...updated },
        }),
      );
      return {
        status: "activity_recorded",
        listing: listingForResponse(updated, { recentActivityLimit }),
        activity,
      };
    },
  };
}
