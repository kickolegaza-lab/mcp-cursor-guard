# mcp-cursor-guard

Signed, filter-bound pagination cursors for MCP servers.

Fixes one specific failure mode: an agent replays a cursor against a different filter and gets back a **valid-looking page that answers a different question**, with no error.

```
list_records(status="open")   -> cursor: 40
list_records(status="closed") -> offset 40 of a different result set
```

Same shape, different rows, no warning. The model summarises it and the answer is wrong.

**Want the production version?** Scoped auth, per-token rate limiting, stdio + Streamable HTTP transport and a full test suite are in the starter kit: **https://legaza.gumroad.com/l/mcp-kit — 19 EUR, one payment.**

Source, issues and the full API: **https://github.com/kickolegaza-lab/mcp-cursor-guard** (MIT).

## Install

```bash
npm install mcp-cursor-guard
```

Node >= 20. No dependencies.

## Use

```js
import { createCursorCodec, buildListResponse, InvalidCursorError } from "mcp-cursor-guard";

const codec = createCursorCodec({
  secret: process.env.CURSOR_SECRET, // >= 16 chars, keep it server-side
  ttlMs: 5 * 60 * 1000,              // stale cursors are rejected
});

// in your list tool
function listRecords({ filters, cursor, limit = 25 }) {
  let offset = 0;
  if (cursor) {
    try {
      ({ offset } = codec.decode(cursor, filters));
    } catch (err) {
      if (err instanceof InvalidCursorError) {
        // err.code === "invalid_cursor", err.reason tells the client why
        throw err;
      }
      throw err;
    }
  }

  const matched = db.count(filters);                    // total matching the filter
  const items = db.find(filters, offset, limit);        // the slice

  return buildListResponse({ matched, items, offset, limit, filters, codec });
}
```

The response tells the model what it actually got:

```json
{
  "matched": 312,
  "returned": 25,
  "complete": false,
  "nextCursor": "eyJ2IjoxLCJmIjoi...",
  "items": ["..."]
}
```

Without `matched` / `returned` / `complete`, a model has no way to know it is looking at a slice. It will write "there are 25 open tickets" and be wrong by 287.

## What the cursor contains

```
payload = { v, f: filterFingerprint(filters), o: offset, exp }
cursor  = base64url(payload) + "." + hmacSha256(payload, secret)
```

On the way in the fingerprint is recomputed from the current filters and compared with `timingSafeEqual`. Mismatch, bad signature, wrong version and expiry all raise `InvalidCursorError` with `code: "invalid_cursor"` and a message that tells the client to start from the first page. A replayed cursor is loud instead of silent.

`filterFingerprint` is order-insensitive: `{a:1,b:2}` and `{b:2,a:1}` produce the same fingerprint.

## API

| Export | Purpose |
|---|---|
| `createCursorCodec({ secret, ttlMs })` | `encode({ filters, offset })` / `decode(cursor, filters)` |
| `buildListResponse({ matched, items, offset, limit, filters, codec })` | structured page with `nextCursor` or `null` |
| `filterFingerprint(filters)` | stable fingerprint of a filter object |
| `InvalidCursorError` | thrown on any invalid cursor, `code: "invalid_cursor"` |

## Scope

This package is the cursor layer only. Auth, per-token rate limiting, the stdio + Streamable HTTP transport setup, and the test suite around all of it live in the starter kit (19 EUR, one payment): **https://legaza.gumroad.com/l/mcp-kit**

If you only need the cursor logic, the code above is complete and MIT licensed. Use it.

## License

MIT
