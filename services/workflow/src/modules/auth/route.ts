import { Router } from "express";
import { z } from "zod";
import { ValidationError } from "@skillpass/contracts";
import type { AuthService } from "./service.js";

const loginBodySchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export function createAuthRouter(authService: AuthService): Router {
  const router = Router();

  router.post("/login", async (req, res, next) => {
    try {
      const parsed = loginBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError("Invalid login payload", parsed.error.flatten());
      }
      const result = await authService.login(
        parsed.data.email,
        parsed.data.password,
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
