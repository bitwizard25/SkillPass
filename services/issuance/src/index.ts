import { mkdir } from "node:fs/promises";
import amqp from "amqplib";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import {
  createLogger,
  OutboxPoller,
  assertSkillPassTopology,
} from "@skillpass/contracts";
import { createIssuanceApp } from "./app.js";
import {
  CERT_STORAGE_DIR,
  ISSUANCE_PORT,
  RABBITMQ_URL,
} from "./common/config.js";
import { getDb } from "./common/db.js";
import { outboxEvents } from "./common/schema.js";
import {
  startCancelRequestedConsumer,
  startCorrectionApprovedConsumer,
} from "./modules/certificates/consumer.js";
import { startBatchApprovedConsumer } from "./modules/jobs/consumer.js";

const logger = createLogger({ name: "issuance" });

async function main(): Promise<void> {
  await mkdir(CERT_STORAGE_DIR, { recursive: true });

  const { app, services } = createIssuanceApp();
  const db = getDb();

  const server = app.listen(ISSUANCE_PORT, () => {
    logger.info({ port: ISSUANCE_PORT }, "issuance service listening");
  });

  let stopConsumers: Array<() => Promise<void>> = [];

  try {
    const connection = await amqp.connect(RABBITMQ_URL, { heartbeat: 180 });
    const channel = await connection.createChannel();
    const confirm = await connection.createConfirmChannel();
    await assertSkillPassTopology(confirm);
    const poller = new OutboxPoller({
      db: db as unknown as PostgresJsDatabase,
      outboxTable: outboxEvents,
      channel: confirm,
      logger: createLogger({ name: "issuance.outbox" }),
    });
    poller.start();

    stopConsumers = [
      await startBatchApprovedConsumer({
        db,
        channel,
        issuanceService: services.issuance,
      }),
      await startCancelRequestedConsumer({
        db,
        channel,
        certificatesService: services.certificates,
      }),
      await startCorrectionApprovedConsumer({
        db,
        channel,
        certificatesService: services.certificates,
      }),
    ];

    logger.info("issuance consumers started");

    const shutdown = async () => {
      for (const stop of stopConsumers) {
        await stop();
      }
      await poller.stop();
      await channel.close();
      await confirm.close();
      await connection.close();
      server.close();
      process.exit(0);
    };

    process.on("SIGINT", () => {
      void shutdown();
    });
    process.on("SIGTERM", () => {
      void shutdown();
    });
  } catch (err: unknown) {
    logger.warn(
      { err },
      "RabbitMQ unavailable — HTTP API started without consumers",
    );
  }
}

main().catch((err: unknown) => {
  logger.error({ err }, "issuance service failed to start");
  process.exit(1);
});
