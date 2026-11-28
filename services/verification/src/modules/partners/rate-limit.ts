import { randomUUID } from "node:crypto";
import type { Redis } from "ioredis";
import { DomainError } from "@skillpass/contracts";
import { RATE_LIMIT_WINDOW_MS } from "../../common/config.js";

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
local count = redis.call('ZCARD', key)

if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retryAfterMs = window
  if oldest[2] ~= nil then
    retryAfterMs = math.max(1, (tonumber(oldest[2]) + window) - now)
  end
  return {0, math.ceil(retryAfterMs / 1000)}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window + 1000)
return {1, 0}
`;

export class RateLimitExceededError extends DomainError {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super("Rate limit exceeded", {
      code: "DOMAIN_ERROR",
      statusCode: 429,
      details: { retryAfter: retryAfterSeconds },
    });
    this.name = "RateLimitExceededError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export async function assertPartnerRateLimit(
  redis: Redis,
  partnerId: string,
  limitPerMin: number,
): Promise<void> {
  const key = `rl:partner:${partnerId}`;
  const now = Date.now();
  const result = (await redis.eval(
    SLIDING_WINDOW_LUA,
    1,
    key,
    String(now),
    String(RATE_LIMIT_WINDOW_MS),
    String(limitPerMin),
    randomUUID(),
  )) as [number, number];

  const allowed = Number(result[0]);
  const retryAfter = Number(result[1]);
  if (allowed === 0) {
    throw new RateLimitExceededError(Math.max(1, retryAfter));
  }
}
