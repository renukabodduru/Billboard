interface BucketEntry {
  timestamps: number[];
}

const globalForRateLimit = globalThis as unknown as {
  ledgerLensRateLimitBuckets?: Map<string, BucketEntry>;
};

function getStore(): Map<string, BucketEntry> {
  if (!globalForRateLimit.ledgerLensRateLimitBuckets) {
    globalForRateLimit.ledgerLensRateLimitBuckets = new Map();
  }
  return globalForRateLimit.ledgerLensRateLimitBuckets;
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0].trim() || "unknown";
  }
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}

export function checkRateLimit(params: {
  key: string;
  limit: number;
  windowMs: number;
}): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  const store = getStore();
  const now = Date.now();
  const cutoff = now - params.windowMs;

  const existing = store.get(params.key);
  const recent = existing ? existing.timestamps.filter((t) => t > cutoff) : [];

  if (recent.length >= params.limit) {
    const oldest = recent[0];
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + params.windowMs - now) / 1000)
    );
    store.set(params.key, { timestamps: recent });
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  recent.push(now);
  store.set(params.key, { timestamps: recent });

  return {
    allowed: true,
    remaining: Math.max(0, params.limit - recent.length),
    retryAfterSeconds: 0,
  };
}
