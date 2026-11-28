import { and, eq, lte, or, isNull } from "drizzle-orm";
import {
  webhookDeliveries,
  type WebhookDelivery,
  type WebhookDeliveryInsert,
} from "./schema.js";
import type { NotificationDb } from "../../common/db.js";
import { WEBHOOK_STATUS } from "../../common/constants.js";

type Tx = Parameters<Parameters<NotificationDb["transaction"]>[0]>[0];
type DbOrTx = NotificationDb | Tx;

export class WebhooksRepository {
  constructor(private readonly db: NotificationDb) {}

  async insert(
    values: WebhookDeliveryInsert,
    executor: DbOrTx = this.db,
  ): Promise<WebhookDelivery> {
    const [row] = await executor
      .insert(webhookDeliveries)
      .values(values)
      .returning();
    if (!row) throw new Error("Failed to insert webhook_delivery");
    return row;
  }

  async findById(
    id: string,
    executor: DbOrTx = this.db,
  ): Promise<WebhookDelivery | undefined> {
    const rows = await executor
      .select()
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.id, id))
      .limit(1);
    return rows[0];
  }

  async updateById(
    id: string,
    values: Partial<WebhookDeliveryInsert>,
    executor: DbOrTx = this.db,
  ): Promise<WebhookDelivery> {
    const [row] = await executor
      .update(webhookDeliveries)
      .set(values)
      .where(eq(webhookDeliveries.id, id))
      .returning();
    if (!row) throw new Error(`webhook_delivery ${id} not found`);
    return row;
  }

  async listDueRetries(now: Date = new Date()): Promise<WebhookDelivery[]> {
    return this.db
      .select()
      .from(webhookDeliveries)
      .where(
        and(
          eq(webhookDeliveries.status, WEBHOOK_STATUS.RETRYING),
          or(
            isNull(webhookDeliveries.nextRetryAt),
            lte(webhookDeliveries.nextRetryAt, now),
          ),
        ),
      );
  }
}
