import type { NextFunction, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import {
  ConflictError,
  errorMiddleware,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "./errors.js";

function mockRes() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res as unknown as Response & { statusCode: number; body: unknown };
}

describe("errorMiddleware", () => {
  const next = vi.fn() as unknown as NextFunction;
  const req = { correlationId: "corr-1" } as Request;

  it("maps typed domain errors to HTTP statuses", () => {
    const cases = [
      [new ValidationError("bad"), 400],
      [new ForbiddenError("nope"), 403],
      [new NotFoundError("missing"), 404],
      [new ConflictError("dup"), 409],
    ] as const;

    for (const [err, status] of cases) {
      const res = mockRes();
      errorMiddleware(err, req, res, next);
      expect(res.statusCode).toBe(status);
      expect(res.body).toMatchObject({
        error: err.code,
        message: err.message,
        correlationId: "corr-1",
      });
    }
  });

  it("maps unknown errors to 500", () => {
    const res = mockRes();
    errorMiddleware(new Error("boom"), req, res, next);
    expect(res.statusCode).toBe(500);
  });
});
