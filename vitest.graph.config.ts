import { defineConfig } from "vitest/config";

// Kun til `npm run test:graph` og `npm run test:graph:send`, også på Windows.
export default defineConfig(({ mode }) => ({
  test: { include: ["test/graph.integration.test.ts"], reporters: ["default"], env: { GRAPH_INTEGRATION: mode === "send" ? "send" : "laes" } },
}));
