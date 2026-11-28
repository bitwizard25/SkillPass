import amqp from "amqplib";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import {
  assertSkillPassTopology,
  createLogger,
  OutboxPoller,
} from "@skillpass/contracts";
import { createVerificationApp } from "./app.js";
import { RABBITMQ_URL, VERIFICATION_PORT } from "./common/config.js";
import { closeDb, getDb } from "./common/db.js";
import { outboxEvents } from "./common/schema.js";
import { closeRedis } from "./common/redis.js";
import { startCertificateConsumers } from "./modules/certificates/consumer.js";

async function main(): Promise<void> {
  const { app, services } = await createVerificationApp();

  let stopConsumers: (() => Promise<void>) | null = null;
  let stopPoller: (() => Promise<void>) | null = null;
  try {
    const connection = await amqp.connect(RABBITMQ_URL, { heartbeat: 180 });
    const channel = await connection.createConfirmChannel();
    const publishChannel = await connection.createConfirmChannel();
    await assertSkillPassTopology(publishChannel);
    const poller = new OutboxPoller({
      db: getDb() as unknown as PostgresJsDatabase,
      outboxTable: outboxEvents,
      channel: publishChannel,
      logger: createLogger({ name: "verification.outbox" }),
    });
    poller.start();
    stopPoller = () => poller.stop();
    stopConsumers = await startCertificateConsumers({
      db: getDb(),
      channel,
      certificatesService: services.certificates,
    });
  } catch (err) {
    console.warn("RabbitMQ consumers not started:", err);
  }

  const server = app.listen(VERIFICATION_PORT, () => {
    console.log(`verification service listening on ${VERIFICATION_PORT}`);
  });

  async function shutdown(): Promise<void> {
    if (stopPoller) await stopPoller();
    if (stopConsumers) await stopConsumers();
    server.close(async () => {
      await closeRedis();
      await closeDb();
      process.exit(0);
    });
  }

  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
