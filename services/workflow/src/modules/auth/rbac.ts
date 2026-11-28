import type { NextFunction, Request, Response } from "express";
import { ForbiddenError } from "@skillpass/contracts";
import type { UserRole } from "../../common/constants.js";
import type { AuthenticatedUser, AuthService } from "./service.js";

export type AuthedRequest = Request & { user?: AuthenticatedUser };

export function createAuthMiddleware(authService: AuthService) {
  return function authenticate(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): void {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      next(new ForbiddenError("Missing bearer token"));
      return;
    }
    const token = header.slice("Bearer ".length).trim();
    try {
      (req as AuthedRequest).user = authService.verifyToken(token);
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireRoles(...roles: UserRole[]) {
  return function enforceRoles(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): void {
    const user = (req as AuthedRequest).user;
    if (!user) {
      next(new ForbiddenError("Unauthenticated"));
      return;
    }
    if (!roles.includes(user.role)) {
      next(new ForbiddenError("Insufficient role"));
      return;
    }
    next();
  };
}
