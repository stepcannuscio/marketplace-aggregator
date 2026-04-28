import react from "@vitejs/plugin-react";
import { connect } from "node:net";
import { defineConfig } from "vitest/config";

const apiPort = 4000;
const apiHost = "localhost";
const apiTarget = `http://${apiHost}:${apiPort}`;
const apiReadinessProbeTimeoutMs = 150;

function isApiReady() {
  return new Promise<boolean>((resolve) => {
    const socket = connect(apiPort, apiHost);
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

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": {
        target: apiTarget,
        changeOrigin: true,
        bypass: async (request, response) => {
          if (!response) {
            return undefined;
          }

          if (await isApiReady()) {
            return undefined;
          }

          response.writeHead(503, {
            "Content-Type": "application/json; charset=utf-8",
          });
          response.end(
            JSON.stringify({
              error: {
                code: "api_unavailable",
                message: "Local listings API is still starting.",
              },
            }),
          );

          return request.url;
        },
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
  },
});
