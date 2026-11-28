import bcrypt from "bcryptjs";
import jwt, { type SignOptions } from "jsonwebtoken";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@skillpass/contracts";
import { JWT_EXPIRES_IN, JWT_SECRET } from "../../common/config.js";
import type { UserRole } from "../../common/constants.js";
import type { AuthRepository } from "./repository.js";
import type { UserRow } from "./schema.js";

export type AuthClaims = {
  sub: string;
  email: string;
  role: UserRole;
  districtId: string | null;
  centreId: string | null;
  name: string;
};

export type AuthenticatedUser = AuthClaims & { id: string };

export class AuthService {
  constructor(private readonly repo: AuthRepository) {}

  async login(email: string, password: string): Promise<{
    token: string;
    user: AuthClaims;
  }> {
    if (!email || !password) {
      throw new ValidationError("email and password are required");
    }
    const user = await this.repo.findByEmail(email.toLowerCase());
    if (!user) {
      throw new ForbiddenError("Invalid credentials");
    }
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) {
      throw new ForbiddenError("Invalid credentials");
    }
    const claims = toClaims(user);
    const signOptions = {
      expiresIn: JWT_EXPIRES_IN,
    } as SignOptions;
    const token = jwt.sign(claims, JWT_SECRET, signOptions);
    return { token, user: claims };
  }

  async requireUser(userId: string): Promise<UserRow> {
    const user = await this.repo.findById(userId);
    if (!user) throw new NotFoundError("User not found");
    return user;
  }

  verifyToken(token: string): AuthenticatedUser {
    try {
      const payload = jwt.verify(token, JWT_SECRET) as AuthClaims;
      return { ...payload, id: payload.sub };
    } catch {
      throw new ForbiddenError("Invalid or expired token");
    }
  }
}

function toClaims(user: UserRow): AuthClaims {
  return {
    sub: user.id,
    email: user.email,
    role: user.role,
    districtId: user.districtId,
    centreId: user.centreId,
    name: user.name,
  };
}
