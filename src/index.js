import { createHmac, timingSafeEqual } from "node:crypto";

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const CURSOR_VERSION = 1;

export class InvalidCursorError extends Error {
  constructor(message, reason) {
    super(message);
    this.name = "InvalidCursorError";
    this.code = "invalid_cursor";
    this.reason = reason;
  }
}

/**
 * Stable JSON: object keys sorted recursively, so the same filters always
 * produce the same fingerprint regardless of key order.
 */
function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(stableStringify).join(",") + "]";
  const keys = Object.keys(value).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + stableStringify(value[k])).join(",") + "}";
}

export function filterFingerprint(filters) {
  const normalized = filters === undefined ? null : filters;
  return createHmac("sha256", "fingerprint").update(stableStringify(normalized)).digest("base64url").slice(0, 22);
}

function sign(payloadB64, secret) {
  return createHmac("sha256", secret).update(payloadB64).digest("base64url");
}

function safeEqual(a, b) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Creates a cursor codec bound to one secret.
 * Cursors are opaque to the client: base64url(payload) + "." + hmac.
 */
export function createCursorCodec({ secret, ttlMs = DEFAULT_TTL_MS } = {}) {
  if (typeof secret !== "string" || secret.length < 16) {
    throw new Error("createCursorCodec: secret must be a string of at least 16 characters");
  }
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new Error("createCursorCodec: ttlMs must be a positive number");
  }

  function encode({ filters, offset }) {
    if (!Number.isInteger(offset) || offset < 0) {
      throw new Error("encode: offset must be a non-negative integer");
    }
    const payload = {
      v: CURSOR_VERSION,
      f: filterFingerprint(filters),
      o: offset,
      exp: Date.now() + ttlMs,
    };
    const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
    return payloadB64 + "." + sign(payloadB64, secret);
  }

  function decode(cursor, filters) {
    if (typeof cursor !== "string" || cursor.length === 0) {
      throw new InvalidCursorError("Cursor is missing. Start again from the first page.", "missing");
    }
    const parts = cursor.split(".");
    if (parts.length !== 2) {
      throw new InvalidCursorError("Cursor is malformed. Start again from the first page.", "malformed");
    }
    const [payloadB64, signature] = parts;
    if (!safeEqual(signature, sign(payloadB64, secret))) {
      throw new InvalidCursorError("Cursor signature does not verify. Start again from the first page.", "bad_signature");
    }

    let payload;
    try {
      payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    } catch {
      throw new InvalidCursorError("Cursor payload is unreadable. Start again from the first page.", "unreadable");
    }

    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new InvalidCursorError("Cursor payload is unreadable. Start again from the first page.", "unreadable");
    }

    if (payload.v !== CURSOR_VERSION) {
      throw new InvalidCursorError("Cursor version is no longer supported. Start again from the first page.", "bad_version");
    }
    if (typeof payload.exp !== "number" || Date.now() > payload.exp) {
      throw new InvalidCursorError("Cursor expired. Start again from the first page.", "expired");
    }
    if (payload.f !== filterFingerprint(filters)) {
      throw new InvalidCursorError(
        "Cursor was issued for different filters. Start again from the first page.",
        "filter_mismatch",
      );
    }
    if (!Number.isInteger(payload.o) || payload.o < 0) {
      throw new InvalidCursorError("Cursor offset is invalid. Start again from the first page.", "bad_offset");
    }

    return { offset: payload.o };
  }

  return { encode, decode };
}

/**
 * Builds a list response that states what it actually did, so a model can tell
 * a slice from the whole result set.
 */
export function buildListResponse({ matched, items, offset, limit, filters, codec }) {
  if (!Array.isArray(items)) throw new Error("buildListResponse: items must be an array");
  if (!Number.isInteger(matched) || matched < 0) throw new Error("buildListResponse: matched must be a non-negative integer");
  if (!Number.isInteger(limit) || limit <= 0) throw new Error("buildListResponse: limit must be a positive integer");
  if (!Number.isInteger(offset) || offset < 0) throw new Error("buildListResponse: offset must be a non-negative integer");
  if (!codec || typeof codec.encode !== "function") throw new Error("buildListResponse: codec is required");

  const page = items.slice(0, limit);
  const nextOffset = offset + page.length;
  const complete = nextOffset >= matched;

  return {
    matched,
    returned: page.length,
    complete,
    nextCursor: complete ? null : codec.encode({ filters, offset: nextOffset }),
    items: page,
  };
}
