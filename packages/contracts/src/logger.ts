import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import pino, { type Logger, type LoggerOptions } from "pino";

export type { Logger };

const CORRELATION_HEADER = "x-correlation-id";

export function createLogger(options: LoggerOptions = {}): Logger {
  return pino({
    level: process.env.LOG_LEVEL ?? "info",
    ...options,
  });
}

export type RequestWithContext = Request & {
  correlationId: string;
  log: Logger;
};

export function correlationMiddleware(logger: Logger) {
  return function bindCorrelationId(
    req: Request,
    res: Response,
    next: NextFunction,
  ): void {
    const headerValue = req.headers[CORRELATION_HEADER];
    const correlationId =
      typeof headerValue === "string" && headerValue.length > 0
        ? headerValue
        : randomUUID();

    const reqWithContext = req as RequestWithContext;
    reqWithContext.correlationId = correlationId;
    reqWithContext.log = logger.child({ correlationId });
    res.setHeader(CORRELATION_HEADER, correlationId);
    next();
  };
}
