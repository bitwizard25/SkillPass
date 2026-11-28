import { and, eq, isNull, lte, gte } from "drizzle-orm";
import type { WorkflowDb } from "../../common/db.js";
import {
  officerDelegations,
  type OfficerDelegationRow,
} from "./schema.js";

type Tx = Parameters<Parameters<WorkflowDb["transaction"]>[0]>[0];
type DbOrTx = WorkflowDb | Tx;

export class DelegationsRepository {
  constructor(private readonly db: WorkflowDb) {}

  async findActiveDelegation(input: {
    delegateId: string;
    delegatorId: string;
    districtId: string;
    now: Date;
  }): Promise<OfficerDelegationRow | undefined> {
    const [row] = await this.db
      .select()
      .from(officerDelegations)
      .where(
        and(
          eq(officerDelegations.delegateId, input.delegateId),
          eq(officerDelegations.delegatorId, input.delegatorId),
          eq(officerDelegations.districtId, input.districtId),
          isNull(officerDelegations.revokedAt),
          lte(officerDelegations.startsAt, input.now),
          gte(officerDelegations.expiresAt, input.now),
        ),
      )
      .limit(1);
    return row;
  }

  async findAnyDelegation(input: {
    delegateId: string;
    delegatorId: string;
    districtId: string;
  }): Promise<OfficerDelegationRow | undefined> {
    const [row] = await this.db
      .select()
      .from(officerDelegations)
      .where(
        and(
          eq(officerDelegations.delegateId, input.delegateId),
          eq(officerDelegations.delegatorId, input.delegatorId),
          eq(officerDelegations.districtId, input.districtId),
        ),
      )
      .limit(1);
    return row;
  }

  async findActiveDelegateFor(
    delegatorId: string,
    districtId: string,
    now: Date,
    db: DbOrTx = this.db,
  ): Promise<OfficerDelegationRow | undefined> {
    const [row] = await db
      .select()
      .from(officerDelegations)
      .where(
        and(
          eq(officerDelegations.delegatorId, delegatorId),
          eq(officerDelegations.districtId, districtId),
          isNull(officerDelegations.revokedAt),
          lte(officerDelegations.startsAt, now),
          gte(officerDelegations.expiresAt, now),
        ),
      )
      .limit(1);
    return row;
  }

  async insertDelegation(values: {
    delegatorId: string;
    delegateId: string;
    districtId: string;
    startsAt: Date;
    expiresAt: Date;
  }): Promise<OfficerDelegationRow> {
    const [row] = await this.db
      .insert(officerDelegations)
      .values(values)
      .returning();
    if (!row) throw new Error("failed to insert delegation");
    return row;
  }
}
