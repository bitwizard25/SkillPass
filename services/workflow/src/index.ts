import amqp from "amqplib";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import {
  OutboxPoller,
  assertSkillPassTopology,
  createLogger,
} from "@skillpass/contracts";
import { createWorkflowApp } from "./app.js";
import { RABBITMQ_URL, WORKFLOW_PORT } from "./common/config.js";
import { getDb } from "./common/db.js";
import { outboxEvents } from "./common/schema.js";

const logger = createLogger({ name: "workflow" });
const { app, startWatchdog } = createWorkflowApp();
const stopWatchdog = startWatchdog();

const server = app.listen(WORKFLOW_PORT, () => {
  logger.info({ port: WORKFLOW_PORT }, "workflow service listening");
});

let stopPoller: (() => Promise<void>) | null = null;

async function startOutboxPoller(): Promise<void> {
  const connection = await amqp.connect(RABBITMQ_URL);
  const channel = await connection.createConfirmChannel();
  await assertSkillPassTopology(channel);
  const poller = new OutboxPoller({
    db: getDb() as unknown as PostgresJsDatabase,
    outboxTable: outboxEvents,
    channel,
    logger: createLogger({ name: "workflow.outbox" }),
  });
  poller.start();
  stopPoller = async () => {
    await poller.stop();
    await channel.close();
    await connection.close();
  };
  logger.info("workflow outbox poller started");
}

startOutboxPoller().catch((err: unknown) => {
  logger.warn({ err }, "workflow outbox poller not started");
});

function shutdown(): void {
  stopWatchdog();
  void (async () => {
    if (stopPoller) await stopPoller();
    server.close(() => process.exit(0));
  })();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
