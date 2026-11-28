import { createHash } from "node:crypto";
import {
  ForbiddenError,
  ValidationError,
} from "@skillpass/contracts";
import type { Redis } from "ioredis";
import {
  BULK_VERIFY_MAX_CERTS,
  CERT_CACHE_KEY_PREFIX,
  CERT_CACHE_TTL_SECONDS,
} from "../../common/config.js";
import { CertificatesRepository } from "../certificates/repository.js";
import {
  toPublicCertificateDto,
  type PublicCertificateDto,
} from "../certificates/dto.js";
import { PartnersRepository } from "./repository.js";
import { assertPartnerRateLimit } from "./rate-limit.js";
import type { PartnerApiKey } from "./schema.js";

export function hashApiKey(plaintext: string): string {
  return createHash("sha256").update(plaintext).digest("hex");
}

export class PartnersService {
  constructor(
    private readonly partnersRepo: PartnersRepository,
    private readonly certificatesRepo: CertificatesRepository,
    private readonly redis: Redis,
  ) {}

  async authenticate(apiKeyHeader: string | undefined): Promise<PartnerApiKey> {
    if (!apiKeyHeader || apiKeyHeader.trim().length === 0) {
      throw new ForbiddenError("Missing X-API-Key");
    }
    const keyHash = hashApiKey(apiKeyHeader.trim());
    const partner = await this.partnersRepo.findByKeyHash(keyHash);
    if (!partner || !partner.active) {
      throw new ForbiddenError("Invalid API key");
    }
    return partner;
  }

  async bulkVerify(
    partner: PartnerApiKey,
    certificateNumbers: string[],
  ): Promise<{ results: PublicCertificateDto[]; notFound: string[] }> {
    if (certificateNumbers.length === 0) {
      throw new ValidationError("certificateNumbers must not be empty");
    }
    if (certificateNumbers.length > BULK_VERIFY_MAX_CERTS) {
      throw new ValidationError(
        `At most ${BULK_VERIFY_MAX_CERTS} certificate numbers allowed`,
      );
    }

    await assertPartnerRateLimit(
      this.redis,
      partner.id,
      partner.rateLimitPerMin,
    );

    const unique = [...new Set(certificateNumbers)];
    const cacheKeys = unique.map((n) => `${CERT_CACHE_KEY_PREFIX}${n}`);
    const cachedValues = await this.redis.mget(...cacheKeys);

    const resultsByNumber = new Map<string, PublicCertificateDto>();
    const misses: string[] = [];

    for (let i = 0; i < unique.length; i += 1) {
      const number = unique[i]!;
      const cached = cachedValues[i];
      if (cached) {
        resultsByNumber.set(number, JSON.parse(cached) as PublicCertificateDto);
      } else {
        misses.push(number);
      }
    }

    if (misses.length > 0) {
      const rows = await this.certificatesRepo.findByNumbers(misses);
      const pipeline = this.redis.pipeline();
      for (const row of rows) {
        const dto = toPublicCertificateDto(row);
        resultsByNumber.set(row.certificateNumber, dto);
        pipeline.set(
          `${CERT_CACHE_KEY_PREFIX}${row.certificateNumber}`,
          JSON.stringify(dto),
          "EX",
          CERT_CACHE_TTL_SECONDS,
        );
      }
      await pipeline.exec();
    }

    await this.partnersRepo.upsertLookups(partner.id, unique);

    const results: PublicCertificateDto[] = [];
    const notFound: string[] = [];
    for (const number of unique) {
      const dto = resultsByNumber.get(number);
      if (dto) results.push(dto);
      else notFound.push(number);
    }

    return { results, notFound };
  }
}
