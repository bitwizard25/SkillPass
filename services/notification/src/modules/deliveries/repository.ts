import { and, eq } from "drizzle-orm";
import {
  certificateDeliveries,
  type CertificateDelivery,
  type CertificateDeliveryInsert,
} from "./schema.js";
import type { NotificationDb } from "../../common/db.js";

type Tx = Parameters<Parameters<NotificationDb["transaction"]>[0]>[0];
type DbOrTx = NotificationDb | Tx;

export class DeliveriesRepository {
  constructor(private readonly db: NotificationDb) {}

  async findByCertAndCandidate(
    certificateNumber: string,
    candidateId: string,
    executor: DbOrTx = this.db,
  ): Promise<CertificateDelivery | undefined> {
    const rows = await executor
      .select()
      .from(certificateDeliveries)
      .where(
        and(
          eq(certificateDeliveries.certificateNumber, certificateNumber),
          eq(certificateDeliveries.candidateId, candidateId),
        ),
      )
      .limit(1);
    return rows[0];
  }

  async insert(
    values: CertificateDeliveryInsert,
    executor: DbOrTx = this.db,
  ): Promise<CertificateDelivery> {
    const [row] = await executor
      .insert(certificateDeliveries)
      .values(values)
      .returning();
    if (!row) throw new Error("Failed to insert certificate_delivery");
    return row;
  }

  async updateById(
    id: string,
    values: Partial<CertificateDeliveryInsert>,
    executor: DbOrTx = this.db,
  ): Promise<CertificateDelivery> {
    const [row] = await executor
      .update(certificateDeliveries)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(certificateDeliveries.id, id))
      .returning();
    if (!row) throw new Error(`certificate_delivery ${id} not found`);
    return row;
  }
}
