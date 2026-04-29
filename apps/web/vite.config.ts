import react from "@vitejs/plugin-react";
import type { IncomingMessage, ServerResponse } from "node:http";
import { connect } from "node:net";
import { defineConfig } from "vitest/config";

const apiPort = 4000;
const mockMarketplacePort = 4001;
const apiHost = "localhost";
const apiTarget = `http://${apiHost}:${apiPort}`;
const mockMarketplaceTarget = `http://${apiHost}:${mockMarketplacePort}`;
const apiReadinessProbeTimeoutMs = 150;

function isApiReady(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = connect(port, apiHost);
    let settled = false;

    const settle = (ready: boolean) => {
      if (settled) {
        return;
      }

      settled = true;
      socket.destroy();
      resolve(ready);
    };

    socket.setTimeout(apiReadinessProbeTimeoutMs);
    socket.once("connect", () => settle(true));
    socket.once("timeout", () => settle(false));
    socket.once("error", () => settle(false));
  });
}

function createApiProxy(port: number, target: string, unavailableMessage: string) {
  return {
    target,
    changeOrigin: true,
    bypass: async (
      request: IncomingMessage,
      response: ServerResponse | undefined,
    ) => {
      if (!response) {
        return undefined;
      }

      if (await isApiReady(port)) {
        return undefined;
      }

      response.writeHead(503, {
        "Content-Type": "application/json; charset=utf-8",
      });
      response.end(
        JSON.stringify({
          error: {
            code: "api_unavailable",
            message: unavailableMessage,
          },
        }),
      );

      return request.url;
    },
    rewrite: (path: string) => path.replace(/^\/api/, ""),
  };
}

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api/mock-marketplace": createApiProxy(
        mockMarketplacePort,
        mockMarketplaceTarget,
        "Local mock marketplace is still starting.",
      ),
      "/api/listings": createApiProxy(
        apiPort,
        apiTarget,
        "Local listings API is still starting.",
      ),
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
  },
});
