import { defineConfig } from "vitest/config";

// Kun til `npm run test:claude`, også på Windows.
export default defineConfig({ test: { include: ["test/claude.integration.test.ts"], reporters: ["default"], env: { CLAUDE_INTEGRATION: "1" } } });
