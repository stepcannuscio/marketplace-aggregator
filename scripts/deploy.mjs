#!/usr/bin/env node
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const outputsFile = "/tmp/cdk-outputs.json";
const stackName = "MarketplaceAggregatorStack";

function run(cmd, opts = {}) {
  console.log(`\n$ ${cmd}`);
  execSync(cmd, { stdio: "inherit", cwd: repoRoot, ...opts });
}

run("pnpm build");

run(
  `pnpm --filter @marketplace/infra-cdk cdk deploy --require-approval never --outputs-file ${outputsFile}`,
);

const raw = readFileSync(outputsFile, "utf8");
const parsed = JSON.parse(raw);
const outputs = parsed[stackName];
if (!outputs) {
  console.error(
    `Could not find outputs for stack "${stackName}" in ${outputsFile}`,
  );
  process.exit(1);
}

const { WebBucketName, CloudFrontDistributionId, CloudFrontUrl, ApiGatewayUrl } =
  outputs;

if (!WebBucketName || !CloudFrontDistributionId || !CloudFrontUrl) {
  console.error("Missing required CDK outputs:", outputs);
  process.exit(1);
}

run("pnpm --filter @marketplace/web build");
run(`aws s3 sync apps/web/dist s3://${WebBucketName} --delete`);
run(
  `aws cloudfront create-invalidation --distribution-id ${CloudFrontDistributionId} --paths "/*"`,
);

console.log("\n✓ Deploy complete");
console.log(`  App URL: https://${CloudFrontUrl}`);
if (ApiGatewayUrl) {
  console.log(`  API URL: ${ApiGatewayUrl}`);
}
