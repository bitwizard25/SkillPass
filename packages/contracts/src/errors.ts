import type { NextFunction, Request, Response } from "express";

export type ErrorCode =
  | "DOMAIN_ERROR"
  | "CONFLICT"
  | "FORBIDDEN"
  | "VALIDATION_ERROR"
  | "NOT_FOUND";

export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly details?: unknown;

  constructor(
    message: string,
    options?: {
      code?: ErrorCode;
      statusCode?: number;
      details?: unknown;
      cause?: unknown;
    },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "DomainError";
    this.code = options?.code ?? "DOMAIN_ERROR";
    this.statusCode = options?.statusCode ?? 400;
    this.details = options?.details;
  }
}

export class ConflictError extends DomainError {
  constructor(message: string, details?: unknown) {
    super(message, { code: "CONFLICT", statusCode: 409, details });
    this.name = "ConflictError";
  }
}

export class ForbiddenError extends DomainError {
  constructor(message: string, details?: unknown) {
    super(message, { code: "FORBIDDEN", statusCode: 403, details });
    this.name = "ForbiddenError";
  }
}

export class ValidationError extends DomainError {
  constructor(message: string, details?: unknown) {
    super(message, { code: "VALIDATION_ERROR", statusCode: 400, details });
    this.name = "ValidationError";
  }
}

export class NotFoundError extends DomainError {
  constructor(message: string, details?: unknown) {
    super(message, { code: "NOT_FOUND", statusCode: 404, details });
    this.name = "NotFoundError";
  }
}

type RequestWithCorrelation = Request & { correlationId?: string };

export function errorMiddleware(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const correlationId =
    (req as RequestWithCorrelation).correlationId ??
    (typeof req.headers["x-correlation-id"] === "string"
      ? req.headers["x-correlation-id"]
      : undefined);

  if (err instanceof DomainError) {
    res.status(err.statusCode).json({
      error: err.code,
      message: err.message,
      details: err.details,
      correlationId,
    });
    return;
  }

  res.status(500).json({
    error: "INTERNAL_ERROR",
    message: "Internal server error",
    correlationId,
  });
}
