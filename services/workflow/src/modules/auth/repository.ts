import { eq } from "drizzle-orm";
import type { WorkflowDb } from "../../common/db.js";
import { users, type UserInsert, type UserRow } from "./schema.js";

export class AuthRepository {
  constructor(private readonly db: WorkflowDb) {}

  async findByEmail(email: string): Promise<UserRow | undefined> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    return row;
  }

  async findById(id: string): Promise<UserRow | undefined> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return row;
  }

  async insertUser(values: UserInsert): Promise<UserRow> {
    const [row] = await this.db.insert(users).values(values).returning();
    if (!row) throw new Error("failed to insert user");
    return row;
  }
}
