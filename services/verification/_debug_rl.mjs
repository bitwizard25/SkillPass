import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";

const redis = new Redis("redis://localhost:6379");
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

const key = "rl:partner:debug-test";
await redis.del(key);
for (let i = 0; i < 5; i++) {
  const result = await redis.eval(
    SLIDING_WINDOW_LUA,
    1,
    key,
    String(Date.now()),
    String(60_000),
    String(2),
    randomUUID(),
  );
  console.log(i, { result, t0: typeof result?.[0], allowed: Number(result[0]) });
}
await redis.del(key);

const r2 = await redis.eval(
  SLIDING_WINDOW_LUA,
  1,
  key + ":nil",
  String(Date.now()),
  String(60_000),
  "null",
  randomUUID(),
);
console.log("null limit", r2);

// Live check against Docker verification
import postgres from "postgres";
const sql = postgres("postgresql://skillpass:skillpass@localhost:5432/verification_db", {
  max: 1,
});
await sql`update partner_api_keys set rate_limit_per_min = 2 where partner_name = 'partner-beta'`;
const partners = await sql`select id, partner_name, rate_limit_per_min from partner_api_keys`;
console.log("partners", partners);
for (const p of partners) {
  await redis.del(`rl:partner:${p.id}`);
}

const statuses = [];
for (let i = 0; i < 4; i++) {
  const res = await fetch("http://localhost:4003/api/v1/partner/verify/bulk", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-API-Key": "partner-beta-key",
    },
    body: JSON.stringify({ certificateNumbers: ["SP-DEBUG-1"] }),
  });
  statuses.push(res.status);
}
console.log("beta statuses via docker", statuses);
await sql.end({ timeout: 5 });
await redis.quit();
