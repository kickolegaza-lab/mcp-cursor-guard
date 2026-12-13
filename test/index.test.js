import { createHmac } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { createCursorCodec, buildListResponse, InvalidCursorError, filterFingerprint } from "../src/index.js";

const secret = "0123456789abcdef0123456789abcdef";
const codec = createCursorCodec({ secret });

test("round trip keeps the offset", () => {
  const cursor = codec.encode({ filters: { status: "open" }, offset: 40 });
  assert.equal(codec.decode(cursor, { status: "open" }).offset, 40);
});

test("filter key order does not change the fingerprint", () => {
  assert.equal(
    filterFingerprint({ a: 1, b: 2 }),
    filterFingerprint({ b: 2, a: 1 }),
  );
});

test("replaying a cursor against other filters is rejected", () => {
  const cursor = codec.encode({ filters: { status: "open" }, offset: 40 });
  assert.throws(
    () => codec.decode(cursor, { status: "closed" }),
    (err) => err instanceof InvalidCursorError && err.reason === "filter_mismatch" && err.code === "invalid_cursor",
  );
});

test("tampered signature is rejected", () => {
  const cursor = codec.encode({ filters: { status: "open" }, offset: 10 });
  const [payload, sig] = cursor.split(".");
  const flipped = sig.slice(0, -1) + (sig.endsWith("A") ? "B" : "A");
  assert.throws(
    () => codec.decode(payload + "." + flipped, { status: "open" }),
    (err) => err instanceof InvalidCursorError && err.reason === "bad_signature",
  );
});

test("expired cursor is rejected", async () => {
  const shortCodec = createCursorCodec({ secret, ttlMs: 1 });
  const cursor = shortCodec.encode({ filters: null, offset: 5 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.throws(
    () => shortCodec.decode(cursor, null),
    (err) => err instanceof InvalidCursorError && err.reason === "expired",
  );
});

test("malformed and missing cursors are rejected", () => {
  assert.throws(() => codec.decode("", null), (err) => err.reason === "missing");
  assert.throws(() => codec.decode("not-a-cursor", null), (err) => err.reason === "malformed");
});

test("codec refuses a weak secret", () => {
  assert.throws(() => createCursorCodec({ secret: "short" }), /at least 16 characters/);
});

test("list response reports matched, returned and completeness", () => {
  const res = buildListResponse({
    matched: 312,
    items: Array.from({ length: 25 }, (_, i) => i),
    offset: 0,
    limit: 25,
    filters: { status: "open" },
    codec,
  });
  assert.equal(res.matched, 312);
  assert.equal(res.returned, 25);
  assert.equal(res.complete, false);
  assert.ok(res.nextCursor);
  assert.equal(codec.decode(res.nextCursor, { status: "open" }).offset, 25);
});

test("last page has no next cursor", () => {
  const res = buildListResponse({
    matched: 3,
    items: [1, 2, 3],
    offset: 0,
    limit: 25,
    filters: null,
    codec,
  });
  assert.equal(res.complete, true);
  assert.equal(res.nextCursor, null);
});

test("signed payload that is not an object is rejected, not a crash", () => {
  const payloadB64 = Buffer.from("null", "utf8").toString("base64url");
  const sig = createHmac("sha256", secret).update(payloadB64).digest("base64url");
  assert.throws(
    () => codec.decode(payloadB64 + "." + sig, null),
    (err) => err instanceof InvalidCursorError && err.reason === "unreadable",
  );
});

test("empty result is complete, not a broken page", () => {
  const res = buildListResponse({ matched: 0, items: [], offset: 0, limit: 25, filters: null, codec });
  assert.equal(res.returned, 0);
  assert.equal(res.complete, true);
});
