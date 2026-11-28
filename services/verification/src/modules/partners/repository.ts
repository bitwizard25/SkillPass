import { eq, sql } from "drizzle-orm";
import type { VerificationDb } from "../../common/db.js";
import { partnerApiKeys, partnerCertLookups } from "./schema.js";
import type { PartnerApiKey } from "./schema.js";

type Tx = Parameters<Parameters<VerificationDb["transaction"]>[0]>[0];
type DbOrTx = VerificationDb | Tx;

export class PartnersRepository {
  constructor(private readonly db: VerificationDb) {}

  async findByKeyHash(
    keyHash: string,
    db: DbOrTx = this.db,
  ): Promise<PartnerApiKey | null> {
    const rows = await db
      .select()
      .from(partnerApiKeys)
      .where(eq(partnerApiKeys.keyHash, keyHash))
      .limit(1);
    return rows[0] ?? null;
  }

  async findActiveById(
    partnerId: string,
    db: DbOrTx = this.db,
  ): Promise<PartnerApiKey | null> {
    const rows = await db
      .select()
      .from(partnerApiKeys)
      .where(eq(partnerApiKeys.id, partnerId))
      .limit(1);
    const partner = rows[0];
    if (!partner || !partner.active) return null;
    return partner;
  }

  async findPartnersForCertificate(
    certificateNumber: string,
    db: DbOrTx = this.db,
  ): Promise<PartnerApiKey[]> {
    return db
      .select({
        id: partnerApiKeys.id,
        partnerName: partnerApiKeys.partnerName,
        keyHash: partnerApiKeys.keyHash,
        webhookUrl: partnerApiKeys.webhookUrl,
        webhookSecret: partnerApiKeys.webhookSecret,
        rateLimitPerMin: partnerApiKeys.rateLimitPerMin,
        active: partnerApiKeys.active,
      })
      .from(partnerCertLookups)
      .innerJoin(
        partnerApiKeys,
        eq(partnerCertLookups.partnerId, partnerApiKeys.id),
      )
      .where(eq(partnerCertLookups.certificateNumber, certificateNumber));
  }

  async upsertLookups(
    partnerId: string,
    certificateNumbers: string[],
    db: DbOrTx = this.db,
  ): Promise<void> {
    if (certificateNumbers.length === 0) return;
    const now = new Date();
    const values = certificateNumbers.map((certificateNumber) => ({
      partnerId,
      certificateNumber,
      lastCheckedAt: now,
    }));

    await db
      .insert(partnerCertLookups)
      .values(values)
      .onConflictDoUpdate({
        target: [
          partnerCertLookups.partnerId,
          partnerCertLookups.certificateNumber,
        ],
        set: { lastCheckedAt: now },
      });
  }

  async upsertPartner(
    partner: {
      partnerName: string;
      keyHash: string;
      webhookUrl: string;
      webhookSecret: string;
      rateLimitPerMin: number;
      active?: boolean;
    },
    db: DbOrTx = this.db,
  ): Promise<PartnerApiKey> {
    const rows = await db
      .insert(partnerApiKeys)
      .values({
        partnerName: partner.partnerName,
        keyHash: partner.keyHash,
        webhookUrl: partner.webhookUrl,
        webhookSecret: partner.webhookSecret,
        rateLimitPerMin: partner.rateLimitPerMin,
        active: partner.active ?? true,
      })
      .onConflictDoUpdate({
        target: partnerApiKeys.keyHash,
        set: {
          partnerName: partner.partnerName,
          webhookUrl: partner.webhookUrl,
          webhookSecret: partner.webhookSecret,
          rateLimitPerMin: partner.rateLimitPerMin,
          active: partner.active ?? true,
        },
      })
      .returning();

    const row = rows[0];
    if (!row) throw new Error("Failed to upsert partner");
    return row;
  }

  async updateRateLimit(
    partnerId: string,
    rateLimitPerMin: number,
    db: DbOrTx = this.db,
  ): Promise<void> {
    await db
      .update(partnerApiKeys)
      .set({ rateLimitPerMin })
      .where(eq(partnerApiKeys.id, partnerId));
  }

  async wipeLookups(db: DbOrTx = this.db): Promise<void> {
    await db.execute(sql`TRUNCATE TABLE partner_cert_lookups`);
  }
}
