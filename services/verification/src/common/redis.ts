import { Redis } from "ioredis";
import { REDIS_URL } from "./config.js";

const globalForRedis = globalThis as typeof globalThis & {
  __verificationRedis?: Redis;
};

export function getRedis(): Redis {
  if (!globalForRedis.__verificationRedis) {
    globalForRedis.__verificationRedis = new Redis(REDIS_URL, {
      maxRetriesPerRequest: 3,
      lazyConnect: true,
    });
  }
  return globalForRedis.__verificationRedis;
}

export async function closeRedis(): Promise<void> {
  if (globalForRedis.__verificationRedis) {
    await globalForRedis.__verificationRedis.quit();
    delete globalForRedis.__verificationRedis;
  }
}

export async function ensureRedisConnected(): Promise<Redis> {
  const redis = getRedis();
  if (redis.status === "wait" || redis.status === "end") {
    await redis.connect();
  }
  return redis;
}
