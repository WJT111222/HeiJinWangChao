type DeflateFormat = 'gzip' | 'deflate-raw';

export function nativeDecoder(format: DeflateFormat) {
  // Safari may expose the constructor without supporting raw DEFLATE.
  if (typeof DecompressionStream !== 'function') return undefined;
  // eslint-disable-next-line compat/compat -- Absence and unsupported formats use the bounded fallback below.
  try { return new DecompressionStream(format); } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return undefined;
  }
}

// Safari 16.0 lacks DecompressionStream. Keep input completion and the output
// bound equivalent for gzip history and raw DEFLATE in ZIP image responses.
export async function inflateBounded(
  input: Uint8Array, format: DeflateFormat, limit: number, onLimit: () => never,
): Promise<Uint8Array<ArrayBuffer>> {
  const { ZStream, Z_OK, Z_STREAM_END, Z_NO_FLUSH, zlibInflate, zlibInflateInit2, zlibInflateEnd } = await import('pako');
  const stream = new ZStream();
  if (zlibInflateInit2(stream, format === 'gzip' ? 31 : -15) !== Z_OK) throw new Error('无法初始化解压');
  stream.input = input;
  stream.avail_in = input.byteLength;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = new Uint8Array(Math.min(32_768, limit - size + 1));
      stream.output = chunk;
      stream.next_out = 0;
      stream.avail_out = chunk.length;
      const status = zlibInflate(stream, Z_NO_FLUSH);
      size += stream.next_out;
      if (size > limit) onLimit();
      if (stream.next_out > 0) chunks.push(chunk.subarray(0, stream.next_out));
      if (status === Z_STREAM_END && stream.avail_in === 0) break;
      if (status !== Z_OK) throw new Error('压缩数据损坏或未完整结束');
    }
  } finally {
    zlibInflateEnd(stream);
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}
