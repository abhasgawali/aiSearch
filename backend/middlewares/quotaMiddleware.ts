import type { Request, Response, NextFunction } from "express";
import { prisma } from "../db.ts";

const DAILY_USER_LIMIT = Number(process.env.DAILY_USER_LIMIT || 10);
const DAILY_GLOBAL_LIMIT = Number(process.env.DAILY_GLOBAL_LIMIT || 300);

let globalDay = "";
let globalCount = 0;

function utcDay(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function nextUtcMidnight() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

function quotaExceeded(res: Response, message: string, limit: number) {
  const resetAt = nextUtcMidnight();
  res.setHeader("Retry-After", Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000)));
  return res.status(429).json({
    error: message,
    limit,
    resetAt: resetAt.toISOString(),
  });
}

/**
 * Simple daily quota on expensive endpoints. User usage is derived from persisted
 * User messages, so it survives restarts without an extra table. The global cap
 * is process-local and protects the shared FreeAI/Tavily credentials on Render's
 * single free instance.
 */
export async function quotaMiddleware(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = res.locals.user?.id as string | undefined;
    if (!userId) {
      return res.status(401).json({ error: "Authentication required" });
    }

    const since = new Date();
    since.setUTCHours(0, 0, 0, 0);

    const used = await prisma.message.count({
      where: {
        role: "User",
        createdAt: { gte: since },
        conversation: { userId },
      },
    });

    if (used >= DAILY_USER_LIMIT) {
      return quotaExceeded(res, "Daily search limit reached. Please try again tomorrow.", DAILY_USER_LIMIT);
    }

    const today = utcDay();
    if (today !== globalDay) {
      globalDay = today;
      globalCount = 0;
    }

    if (globalCount >= DAILY_GLOBAL_LIMIT) {
      return quotaExceeded(res, "The shared daily search limit has been reached. Please try again tomorrow.", DAILY_GLOBAL_LIMIT);
    }

    globalCount += 1;
    res.setHeader("X-Quota-Remaining", String(Math.max(0, DAILY_USER_LIMIT - used - 1)));
    next();
  } catch (error) {
    next(error);
  }
}
