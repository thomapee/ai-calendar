type HasBody = { body: ReadableStream<Uint8Array> | null };

/**
 * Reads a body, cancelling the stream as soon as it passes the cap; null if over.
 * The cap is counted on the stream itself, because Content-Length can be absent or understated.
 */
export async function readCappedBytes(
  source: HasBody,
  maxBytes: number,
): Promise<Uint8Array | null> {
  if (!source.body) return new Uint8Array(0);
  const reader = source.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** `readCappedBytes` decoded as UTF-8 text; null if over. */
export async function readCapped(
  source: HasBody,
  maxBytes: number,
): Promise<string | null> {
  const bytes = await readCappedBytes(source, maxBytes);
  return bytes === null ? null : new TextDecoder().decode(bytes);
}
