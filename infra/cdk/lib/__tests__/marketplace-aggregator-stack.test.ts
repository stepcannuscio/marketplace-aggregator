import { describe, expect, it } from "vitest";
import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";

import { MarketplaceAggregatorStack } from "../marketplace-aggregator-stack.js";

function synth() {
  const app = new App();
  const stack = new MarketplaceAggregatorStack(app, "TestStack");
  return Template.fromStack(stack);
}

describe("MarketplaceAggregatorStack", () => {
  it("provisions exactly the expected core resources", () => {
    const template = synth();

    template.hasResourceProperties("AWS::Lambda::Function", {
      Handler: "index.listingsApiLambdaHandler",
    });
    template.hasResourceProperties("AWS::Lambda::Function", {
      Handler: "index.webhookReceiverLambdaHandler",
    });
    template.hasResourceProperties("AWS::Lambda::Function", {
      Handler: "index.marketplacePublisherLambdaHandler",
    });
    template.hasResourceProperties("AWS::Lambda::Function", {
      Handler: "index.mockMarketplaceLambdaHandler",
    });
    template.resourceCountIs("AWS::DynamoDB::Table", 1);
    template.resourceCountIs("AWS::SQS::Queue", 2);
    template.resourceCountIs("AWS::S3::Bucket", 1);
    template.resourceCountIs("AWS::CloudFront::Distribution", 1);
    template.resourceCountIs("AWS::ApiGatewayV2::Api", 1);
  });

  it("does not create SNS topics or EventBridge rules/buses", () => {
    const template = synth();

    template.resourceCountIs("AWS::SNS::Topic", 0);
    template.resourceCountIs("AWS::Events::Rule", 0);
    template.resourceCountIs("AWS::Events::EventBus", 0);
  });

  it("creates SSM parameters for the demo token and webhook secret", () => {
    const template = synth();

    template.hasResourceProperties("AWS::SSM::Parameter", {
      Name: "/marketplace-aggregator/demo-token",
    });
    template.hasResourceProperties("AWS::SSM::Parameter", {
      Name: "/marketplace-aggregator/webhook-secret",
    });
  });

  it("wires the publish queue to a DLQ with maxReceiveCount 3", () => {
    const template = synth();

    template.hasResourceProperties("AWS::SQS::Queue", {
      RedrivePolicy: Match.objectLike({
        maxReceiveCount: 3,
      }),
    });
  });

  it("emits the documented stack outputs", () => {
    const template = synth();
    const outputs = template.findOutputs("*");

    expect(Object.keys(outputs)).toEqual(
      expect.arrayContaining([
        "CloudFrontUrl",
        "CloudFrontDistributionId",
        "WebBucketName",
        "ApiGatewayUrl",
      ]),
    );
  });
});
