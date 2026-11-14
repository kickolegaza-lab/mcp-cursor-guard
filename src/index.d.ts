export declare class InvalidCursorError extends Error {
  code: "invalid_cursor";
  reason: string;
  constructor(message: string, reason: string);
}

export declare function filterFingerprint(filters: unknown): string;

export interface CursorCodecOptions {
  secret: string;
  ttlMs?: number;
}

export interface CursorCodec {
  encode(input: { filters: unknown; offset: number }): string;
  decode(cursor: string, filters: unknown): { offset: number };
}

export declare function createCursorCodec(options: CursorCodecOptions): CursorCodec;

export interface ListResponse<T> {
  matched: number;
  returned: number;
  complete: boolean;
  nextCursor: string | null;
  items: T[];
}

export declare function buildListResponse<T>(input: {
  matched: number;
  items: T[];
  offset: number;
  limit: number;
  filters: unknown;
  codec: CursorCodec;
}): ListResponse<T>;
