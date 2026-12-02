import type { NextRequest } from "next/server";

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB (safe under Cloud Run 32 MB HTTP/1 limit)
export const MAX_IMAGE_FILES = 15;

interface RateLimitEntry {
  timestamps: number[];
}

const rateLimitStore = new Map<string, RateLimitEntry>();

function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0].trim() || "unknown";
  }
  return req.headers.get("x-real-ip") || "local";
}

function pruneExpiredBuckets(now: number, maxWindowMs: number): void {
  if (rateLimitStore.size < 500) return;
  rateLimitStore.forEach((entry, key) => {
    const active = entry.timestamps.filter((t) => now - t < maxWindowMs);
    if (active.length === 0) {
      rateLimitStore.delete(key);
    } else {
      entry.timestamps = active;
    }
  });
}

export function checkRateLimit(
  req: NextRequest,
  bucket: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  pruneExpiredBuckets(now, windowMs);

  const key = `${bucket}:${getClientIp(req)}`;
  const entry = rateLimitStore.get(key) || { timestamps: [] };
  const recent = entry.timestamps.filter((t) => now - t < windowMs);

  if (recent.length >= maxRequests) {
    const oldest = recent[0];
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    entry.timestamps = recent;
    rateLimitStore.set(key, entry);
    return { allowed: false, retryAfterSec };
  }

  recent.push(now);
  entry.timestamps = recent;
  rateLimitStore.set(key, entry);
  return { allowed: true, retryAfterSec: 0 };
}

export function formatBytesMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function validateUploadFiles(
  files: File[]
): { ok: true } | { ok: false; status: number; error: string } {
  if (files.length === 0) {
    return { ok: false, status: 400, error: "Nenhum arquivo enviado." };
  }

  if (files.length > MAX_IMAGE_FILES) {
    return {
      ok: false,
      status: 400,
      error: `Envie no máximo ${MAX_IMAGE_FILES} imagens por vez.`,
    };
  }

  let totalBytes = 0;
  for (const file of files) {
    if (file.size > MAX_UPLOAD_BYTES) {
      return {
        ok: false,
        status: 413,
        error: `O arquivo "${file.name}" (${formatBytesMB(file.size)}) excede o limite de ${formatBytesMB(MAX_UPLOAD_BYTES)}.`,
      };
    }
    totalBytes += file.size;
  }

  if (totalBytes > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      status: 413,
      error: `O tamanho total enviado (${formatBytesMB(totalBytes)}) excede o limite de ${formatBytesMB(MAX_UPLOAD_BYTES)}.`,
    };
  }

  return { ok: true };
}
