import type { IncomingMessage, ServerResponse } from "node:http";
import { URL } from "node:url";

import type { CoreHttpRequest, CoreHttpResponse } from "./index.js";

export function readNodeRequestBody(request: IncomingMessage) {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];

    request.on("data", (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });

    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

export function parseNodeRequestPath(request: IncomingMessage) {
  return new URL(request.url ?? "/", `http://${request.headers.host}`).pathname;
}

export async function nodeRequestToCoreRequest(
  request: IncomingMessage,
): Promise<CoreHttpRequest> {
  return {
    method: request.method ?? "GET",
    path: parseNodeRequestPath(request),
    headers: Object.fromEntries(
      Object.entries(request.headers).map(([key, value]) => [
        key,
        Array.isArray(value) ? value[0] : value,
      ]),
    ),
    body: (await readNodeRequestBody(request)).toString("utf8"),
  };
}

export function sendCoreResponse(
  response: ServerResponse,
  result: CoreHttpResponse,
) {
  response.writeHead(result.statusCode, result.headers);
  response.end(result.body);
}
