import { fileURLToPath } from "node:url";
import path from "node:path";

import {
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
} from "aws-cdk-lib";
import {
  HttpApi,
  HttpMethod,
} from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import {
  AllowedMethods,
  CachePolicy,
  Distribution,
  Function as CloudFrontFunction,
  FunctionCode,
  FunctionEventType,
  OriginRequestPolicy,
  ResponseHeadersPolicy,
  ViewerProtocolPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import {
  HttpOrigin,
  S3BucketOrigin,
} from "aws-cdk-lib/aws-cloudfront-origins";
import {
  AttributeType,
  BillingMode,
  Table,
} from "aws-cdk-lib/aws-dynamodb";
import { Runtime } from "aws-cdk-lib/aws-lambda";
import { SqsEventSource } from "aws-cdk-lib/aws-lambda-event-sources";
import { NodejsFunction, OutputFormat } from "aws-cdk-lib/aws-lambda-nodejs";
import { BlockPublicAccess, Bucket } from "aws-cdk-lib/aws-s3";
import { Queue } from "aws-cdk-lib/aws-sqs";
import { StringParameter } from "aws-cdk-lib/aws-ssm";
import type { Construct } from "constructs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "..", "..", "..");
const depsLockFilePath = path.join(repoRoot, "pnpm-lock.yaml");

function serviceEntry(...parts: string[]): string {
  return path.join(repoRoot, "services", ...parts);
}

export class MarketplaceAggregatorStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const table = new Table(this, "ListingsTable", {
      partitionKey: { name: "PK", type: AttributeType.STRING },
      sortKey: { name: "SK", type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const dlq = new Queue(this, "PublishDlq", {
      retentionPeriod: Duration.days(14),
    });

    const publishQueue = new Queue(this, "PublishQueue", {
      visibilityTimeout: Duration.seconds(60),
      deadLetterQueue: { queue: dlq, maxReceiveCount: 3 },
    });

    const demoTokenParam = new StringParameter(this, "DemoTokenParam", {
      parameterName: "/marketplace-aggregator/demo-token",
      stringValue: "demo-token",
    });

    const webhookSecretParam = new StringParameter(this, "WebhookSecretParam", {
      parameterName: "/marketplace-aggregator/webhook-secret",
      stringValue: "local-webhook-secret",
    });

    const lambdaDefaults = {
      runtime: Runtime.NODEJS_22_X,
      depsLockFilePath,
      projectRoot: repoRoot,
      timeout: Duration.seconds(15),
      memorySize: 512,
      bundling: {
        target: "node22",
        format: OutputFormat.ESM,
        mainFields: ["module", "main"],
        banner:
          "import{createRequire as topLevelCreateRequire}from'module';const require=topLevelCreateRequire(import.meta.url);",
      },
    };

    const listingsApiFn = new NodejsFunction(this, "ListingsApiFn", {
      ...lambdaDefaults,
      entry: serviceEntry("listings-api", "src", "index.ts"),
      handler: "listingsApiLambdaHandler",
      environment: {
        LISTINGS_TABLE_NAME: table.tableName,
        PUBLISH_QUEUE_URL: publishQueue.queueUrl,
        DEMO_TOKEN: demoTokenParam.stringValue,
      },
    });
    table.grantReadWriteData(listingsApiFn);
    publishQueue.grantSendMessages(listingsApiFn);

    const webhookReceiverFn = new NodejsFunction(this, "WebhookReceiverFn", {
      ...lambdaDefaults,
      entry: serviceEntry(
        "marketplace-webhook-receiver",
        "src",
        "index.ts",
      ),
      handler: "webhookReceiverLambdaHandler",
      environment: {
        LISTINGS_TABLE_NAME: table.tableName,
        MOCK_MARKETPLACE_WEBHOOK_SECRET: webhookSecretParam.stringValue,
      },
    });
    table.grantReadWriteData(webhookReceiverFn);

    const httpApi = new HttpApi(this, "MarketplaceHttpApi");
    const httpApiUrl = httpApi.url ?? "";

    const publisherFn = new NodejsFunction(this, "PublisherFn", {
      ...lambdaDefaults,
      entry: serviceEntry(
        "marketplace-publisher",
        "src",
        "sqs-handler.ts",
      ),
      handler: "marketplacePublisherLambdaHandler",
      environment: {
        MOCK_MARKETPLACE_URL: httpApiUrl,
        DEMO_TOKEN: demoTokenParam.stringValue,
      },
    });
    publisherFn.addEventSource(
      new SqsEventSource(publishQueue, {
        batchSize: 5,
        reportBatchItemFailures: true,
      }),
    );

    const mockMarketplaceFn = new NodejsFunction(this, "MockMarketplaceFn", {
      ...lambdaDefaults,
      entry: serviceEntry("mock-marketplace", "src", "index.ts"),
      handler: "mockMarketplaceLambdaHandler",
      environment: {
        DEMO_TOKEN: demoTokenParam.stringValue,
        MOCK_MARKETPLACE_WEBHOOK_SECRET: webhookSecretParam.stringValue,
        MOCK_MARKETPLACE_WEBHOOK_URL: `${httpApiUrl}webhooks/mock-marketplace`,
      },
    });

    httpApi.addRoutes({
      path: "/listings",
      methods: [HttpMethod.GET, HttpMethod.POST],
      integration: new HttpLambdaIntegration(
        "ListingsApiIntegration",
        listingsApiFn,
      ),
    });

    httpApi.addRoutes({
      path: "/webhooks/mock-marketplace",
      methods: [HttpMethod.POST],
      integration: new HttpLambdaIntegration(
        "WebhookReceiverIntegration",
        webhookReceiverFn,
      ),
    });

    httpApi.addRoutes({
      path: "/mock-marketplace/{proxy+}",
      methods: [HttpMethod.ANY],
      integration: new HttpLambdaIntegration(
        "MockMarketplaceIntegration",
        mockMarketplaceFn,
      ),
    });

    const bucket = new Bucket(this, "WebBucket", {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      // Prototype convenience: production buckets should use explicit retention
      // and object deletion policies instead of automatic empty-on-destroy.
      autoDeleteObjects: true,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const stripApiPrefix = new CloudFrontFunction(this, "StripApiPrefix", {
      code: FunctionCode.fromInline(`function handler(event) {
  var req = event.request;
  if (req.uri.indexOf('/api/') === 0) {
    req.uri = req.uri.substring(4);
  } else if (req.uri === '/api') {
    req.uri = '/';
  }
  return req;
}`),
    });

    const apiOrigin = new HttpOrigin(
      `${httpApi.apiId}.execute-api.${this.region}.amazonaws.com`,
    );

    const distribution = new Distribution(this, "WebDistribution", {
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessControl(bucket),
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      },
      additionalBehaviors: {
        "/api/*": {
          origin: apiOrigin,
          viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: AllowedMethods.ALLOW_ALL,
          cachePolicy: CachePolicy.CACHING_DISABLED,
          originRequestPolicy:
            OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          responseHeadersPolicy:
            ResponseHeadersPolicy.CORS_ALLOW_ALL_ORIGINS,
          functionAssociations: [
            {
              function: stripApiPrefix,
              eventType: FunctionEventType.VIEWER_REQUEST,
            },
          ],
        },
      },
      defaultRootObject: "index.html",
      errorResponses: [
        {
          httpStatus: 403,
          responseHttpStatus: 200,
          responsePagePath: "/index.html",
        },
      ],
    });

    new CfnOutput(this, "CloudFrontUrl", {
      value: distribution.distributionDomainName,
    });
    new CfnOutput(this, "CloudFrontDistributionId", {
      value: distribution.distributionId,
    });
    new CfnOutput(this, "WebBucketName", { value: bucket.bucketName });
    new CfnOutput(this, "ApiGatewayUrl", { value: httpApiUrl });
  }
}
