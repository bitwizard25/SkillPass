import amqp from "amqplib";
import { createLogger } from "@skillpass/contracts";
import { createNotificationApp } from "./app.js";
import { NOTIFICATION_PORT, RABBITMQ_URL } from "./common/config.js";
import { startNotificationConsumers } from "./consume-events.js";

const logger = createLogger({ name: "notification" });
const { app, services, startRetryWorker } = createNotificationApp();
const stopRetryWorker = startRetryWorker();

const server = app.listen(NOTIFICATION_PORT, () => {
  logger.info({ port: NOTIFICATION_PORT }, "notification service listening");
});

let stopConsumers: (() => Promise<void>) | null = null;

async function startBus(): Promise<void> {
  const connection = await amqp.connect(RABBITMQ_URL, { heartbeat: 180 });
  const channel = await connection.createChannel();
  stopConsumers = await startNotificationConsumers({
    channel,
    deliveries: services.deliveries,
    webhooks: services.webhooks,
  });
  logger.info("notification consumers started");
}

startBus().catch((err: unknown) => {
  logger.warn({ err }, "RabbitMQ consumers not started");
});

function shutdown(): void {
  stopRetryWorker();
  void (async () => {
    if (stopConsumers) await stopConsumers();
    server.close(() => process.exit(0));
  })();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
