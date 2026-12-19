import { randomUUID } from "node:crypto";
import type {
  SessionSync,
  SessionSyncChunk,
  SessionSyncResponse,
} from "../src/features/connections/model/protocol";

export const INLINE_SYNC_BYTES = 4 * 1024 * 1024;
export const SYNC_CHUNK_BYTES = 4 * 1024 * 1024;
const TRANSFER_TTL_MS = 2 * 60_000;
const MAX_TRANSFERS = 8;

const encodedBytes = (value: string) =>
  Buffer.byteLength(JSON.stringify(value));

export class SyncTransfers {
  private transfers = new Map<
    string,
    { sessionId: string; text: string; expires: number }
  >();

  constructor(
    private readonly limits = {
      inline: INLINE_SYNC_BYTES,
      chunk: SYNC_CHUNK_BYTES,
    },
  ) {}

  respond(sessionId: string, sync: SessionSync): SessionSyncResponse {
    // EXTERNAL(UTF-8 / UTF-16): UTF-8 uses at most 3 bytes per UTF-16 code unit (4-byte
    // supplementary characters occupy 2 UTF-16 units), giving a fast upper-bound check before
    // measuring byte length.
    if (sync.kind === "unchanged") return sync;
    const text = JSON.stringify(sync);
    if (
      text.length * 3 <= this.limits.inline ||
      Buffer.byteLength(text) <= this.limits.inline
    )
      return sync;
    this.prune();
    const transfer = randomUUID();
    this.transfers.set(transfer, {
      sessionId,
      text,
      expires: Date.now() + TRANSFER_TTL_MS,
    });
    return { kind: "chunked", transfer, length: text.length };
  }

  chunk(sessionId: string, transfer: string, offset: number): SessionSyncChunk {
    const entry = this.transfers.get(transfer);
    if (!entry || entry.sessionId !== sessionId || entry.expires < Date.now())
      throw new Error("Session transfer expired; reload the session");
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > entry.text.length
    )
      throw new Error("Invalid session transfer offset");
    let end = Math.min(
      entry.text.length,
      offset + Math.max(1, Math.floor((this.limits.chunk * 2) / 3)),
    );
    while (
      end - offset > 1 &&
      encodedBytes(entry.text.slice(offset, end)) > this.limits.chunk
    )
      end = offset + Math.ceil((end - offset) / 2);
    // EXTERNAL(UTF-16 / JSON): Splitting a UTF-16 surrogate pair produces a lone surrogate that
    // strict native JSON parsers reject as invalid JSON text.
    const code = entry.text.charCodeAt(end - 1);
    if (
      end < entry.text.length &&
      end - offset > 1 &&
      code >= 0xd800 &&
      code <= 0xdbff
    )
      end--;
    const data = entry.text.slice(offset, end);
    entry.expires = Date.now() + TRANSFER_TTL_MS;
    if (end === entry.text.length) this.transfers.delete(transfer);
    return { data };
  }

  private prune() {
    const now = Date.now();
    for (const [id, entry] of this.transfers)
      if (entry.expires < now) this.transfers.delete(id);
    while (this.transfers.size >= MAX_TRANSFERS)
      this.transfers.delete(this.transfers.keys().next().value!);
  }
}
