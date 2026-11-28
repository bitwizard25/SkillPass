import { randomUUID } from "node:crypto";
import amqp, { type Channel, type ChannelModel, type ConsumeMessage } from "amqplib";
import type { Response } from "express";
import {
  assertSkillPassTopology,
  SKILLPASS_EVENTS_EXCHANGE,
} from "@skillpass/contracts";
import { RABBITMQ_URL } from "../../common/config.js";
import {
  SSE_HEARTBEAT_INTERVAL_MS,
  SSE_QUEUE_PREFIX,
  SSE_ROUTING_KEY,
} from "./constants.js";

export type SseClient = {
  res: Response;
  close: () => Promise<void>;
};

export class RealtimeService {
  private readonly clients = new Set<SseClient>();

  async openEventStream(res: Response): Promise<SseClient> {
    const connection: ChannelModel = await amqp.connect(RABBITMQ_URL);
    const channel: Channel = await connection.createChannel();
    await assertSkillPassTopology(channel);

    const queue = `${SSE_QUEUE_PREFIX}.${randomUUID()}`;
    await channel.assertQueue(queue, {
      exclusive: true,
      autoDelete: true,
      durable: false,
    });
    await channel.bindQueue(queue, SKILLPASS_EVENTS_EXCHANGE, SSE_ROUTING_KEY);

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(": keepalive\n\n");
      }
    }, SSE_HEARTBEAT_INTERVAL_MS);

    const { consumerTag } = await channel.consume(
      queue,
      (message: ConsumeMessage | null) => {
        if (!message || res.writableEnded) return;
        const payload = message.content.toString("utf8");
        res.write(`data: ${payload}\n\n`);
        channel.ack(message);
      },
      { noAck: false },
    );

    // Signal only after queue is bound and the consumer is active.
    res.write(": connected\n\n");

    let closed = false;
    const close = async (): Promise<void> => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      this.clients.delete(client);
      try {
        await channel.cancel(consumerTag);
      } catch {
        // ignore
      }
      try {
        await channel.close();
      } catch {
        // ignore
      }
      try {
        await connection.close();
      } catch {
        // ignore
      }
      if (!res.writableEnded) {
        res.end();
      }
    };

    const client: SseClient = { res, close };
    this.clients.add(client);

    res.on("close", () => {
      void close();
    });

    return client;
  }

  async closeAll(): Promise<void> {
    const open = [...this.clients];
    await Promise.all(open.map((client) => client.close()));
  }
}
