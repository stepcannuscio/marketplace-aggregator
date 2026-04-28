#!/usr/bin/env node
import { App } from "aws-cdk-lib";
import { MarketplaceAggregatorStack } from "../lib/marketplace-aggregator-stack.js";

const app = new App();

new MarketplaceAggregatorStack(app, "MarketplaceAggregatorStack");
