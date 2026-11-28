import { ForbiddenError } from "@skillpass/contracts";
import type { DelegationsRepository } from "./repository.js";
import type { OfficerDelegationRow } from "./schema.js";

/**
 * Invariant #3 / AUDIT: expired or inactive delegations throw 403
 * before the caller performs any DB write.
 */
export class DelegationsService {
  constructor(private readonly repo: DelegationsRepository) {}

  async assertCanActAsDelegator(input: {
    actorId: string;
    delegatorId: string;
    districtId: string;
    now?: Date;
  }): Promise<OfficerDelegationRow> {
    const now = input.now ?? new Date();
    const active = await this.repo.findActiveDelegation({
      delegateId: input.actorId,
      delegatorId: input.delegatorId,
      districtId: input.districtId,
      now,
    });
    if (active) return active;

    throw new ForbiddenError("Delegation is expired or inactive");
  }

  async findActiveDelegateFor(
    delegatorId: string,
    districtId: string,
    now = new Date(),
  ): Promise<OfficerDelegationRow | undefined> {
    return this.repo.findActiveDelegateFor(delegatorId, districtId, now);
  }

  async createDelegation(values: {
    delegatorId?: string;
    actor?: { id: string };
    delegateId: string;
    districtId: string;
    startsAt: Date;
    expiresAt: Date;
  }): Promise<OfficerDelegationRow> {
    const delegatorId = values.delegatorId ?? values.actor?.id;
    if (!delegatorId) {
      throw new ForbiddenError("delegatorId is required");
    }
    return this.repo.insertDelegation({
      delegatorId,
      delegateId: values.delegateId,
      districtId: values.districtId,
      startsAt: values.startsAt,
      expiresAt: values.expiresAt,
    });
  }
}
