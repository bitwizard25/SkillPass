import { MOCK_PROVIDERS_PORT } from "./common/config.js";
import { createMockProvidersApp } from "./app.js";

const app = createMockProvidersApp();

const server = app.listen(MOCK_PROVIDERS_PORT, () => {
  console.log(`mock-providers listening on ${MOCK_PROVIDERS_PORT}`);
});

function shutdown(): void {
  server.close(() => process.exit(0));
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
