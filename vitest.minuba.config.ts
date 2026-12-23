import { defineConfig } from "vitest/config";

// Kun til `npm run test:minuba`: slår integrationstesten mod testkunden til, også på Windows.
export default defineConfig({ test: { include: ["test/minuba.integration.test.ts"], reporters: ["default"], env: { MINUBA_INTEGRATION: "1" } } });
