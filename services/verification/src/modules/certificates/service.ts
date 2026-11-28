import { NotFoundError, type EventEnvelope } from "@skillpass/contracts";
import type { Redis } from "ioredis";
import {
  CERT_CACHE_KEY_PREFIX,
  CERT_CACHE_TTL_SECONDS,
} from "../../common/config.js";
import type { VerificationDb } from "../../common/db.js";
import { EVENT_TYPES, insertOutboxEvent } from "../../common/outbox.js";
import { PartnersRepository } from "../partners/repository.js";
import { toPublicCertificateDto, type PublicCertificateDto } from "./dto.js";
import {
  toCertificateProjection,
  type CertificateProjectionInput,
  type ReplayableEvent,
} from "./events.js";
import { CertificatesRepository } from "./repository.js";

type Tx = Parameters<Parameters<VerificationDb["transaction"]>[0]>[0];

export class CertificatesService {
  constructor(
    private readonly db: VerificationDb,
    private readonly certificatesRepo: CertificatesRepository,
    private readonly partnersRepo: PartnersRepository,
    private readonly redis: Redis,
  ) {}

  cacheKey(certificateNumber: string): string {
    return `${CERT_CACHE_KEY_PREFIX}${certificateNumber}`;
  }

  async invalidateCache(certificateNumber: string): Promise<void> {
    await this.redis.del(this.cacheKey(certificateNumber));
  }

  async flushCertCache(): Promise<void> {
    let cursor = "0";
    do {
      const [next, keys] = await this.redis.scan(
        cursor,
        "MATCH",
        `${CERT_CACHE_KEY_PREFIX}*`,
        "COUNT",
        200,
      );
      cursor = next;
      if (keys.length > 0) {
        await this.redis.del(...keys);
      }
    } while (cursor !== "0");
  }

  async verifyPublic(certificateNumber: string): Promise<PublicCertificateDto> {
    const key = this.cacheKey(certificateNumber);
    const cached = await this.redis.get(key);
    if (cached) {
      return JSON.parse(cached) as PublicCertificateDto;
    }

    const row = await this.certificatesRepo.findByNumber(certificateNumber);
    if (!row) {
      throw new NotFoundError(`Certificate ${certificateNumber} not found`);
    }

    const dto = toPublicCertificateDto(row);
    await this.redis.set(key, JSON.stringify(dto), "EX", CERT_CACHE_TTL_SECONDS);
    return dto;
  }

  async applyProjection(
    projection: CertificateProjectionInput,
    tx: Tx,
  ): Promise<boolean> {
    const existing = await this.certificatesRepo.findByNumber(
      projection.certificateNumber,
      tx,
    );

    const candidateName =
      projection.candidateName !== "Unknown"
        ? projection.candidateName
        : (existing?.candidateName ?? projection.candidateName);
    const courseName =
      projection.courseName !== "Unknown"
        ? projection.courseName
        : (existing?.courseName ?? projection.courseName);
    const issuedAt = existing?.issuedAt ?? projection.issuedAt;

    const applied = await this.certificatesRepo.upsertIfNewer(
      {
        certificateNumber: projection.certificateNumber,
        candidateName,
        courseName,
        status: projection.status,
        replacedByNumber: projection.replacedByNumber,
        aggregateVersion: projection.aggregateVersion,
        issuedAt,
        updatedAt: new Date(),
      },
      tx,
    );

    if (!applied) {
      return false;
    }

    if (
      projection.eventType === EVENT_TYPES.CERTIFICATE_CANCELLED ||
      projection.eventType === EVENT_TYPES.CERTIFICATE_REPLACED
    ) {
      const partners = await this.partnersRepo.findPartnersForCertificate(
        projection.certificateNumber,
        tx,
      );

      for (const partner of partners) {
        if (!partner.active) continue;
        const changeType =
          projection.eventType === EVENT_TYPES.CERTIFICATE_REPLACED
            ? "certificate.replaced"
            : "certificate.cancelled";
        await insertOutboxEvent(tx, {
          eventType: EVENT_TYPES.PARTNER_WEBHOOK_REQUIRED,
          aggregateId: projection.certificateNumber,
          aggregateVersion: projection.aggregateVersion,
          correlationId: projection.correlationId,
          causationId: projection.eventId,
          payload: {
            partnerId: partner.id,
            targetUrl: partner.webhookUrl,
            sourceEventId: projection.eventId,
            certificateNumber: projection.certificateNumber,
            changeType,
          },
        });
      }
    }

    return true;
  }

  async handleLifecycleEvent(event: EventEnvelope, tx: Tx): Promise<boolean> {
    const projection = toCertificateProjection(event);
    if (!projection) return false;
    return this.applyProjection(projection, tx);
  }

  async replayEvent(event: EventEnvelope | ReplayableEvent): Promise<boolean> {
    const projection = toCertificateProjection(event);
    if (!projection) return false;

    const applied = await this.db.transaction(async (tx) => {
      return this.applyProjection(projection, tx);
    });

    if (applied) {
      await this.invalidateCache(projection.certificateNumber);
    }
    return applied;
  }

  async afterConsumerApply(
    certificateNumber: string,
    applied: boolean,
  ): Promise<void> {
    if (applied) {
      await this.invalidateCache(certificateNumber);
    }
  }
}
