/**
 * `body`, passed through unbuffered, but errored as soon as more than `max`
 * bytes have gone by -- which cancels `body` and fails whatever is reading
 * the result (the upload to the collector). A declared Content-Length is
 * checked before this, but it's the client's claim; this caps what's
 * actually sent. `exceeded()` tells that failure apart from any other.
 */
export function capBytes(
  body: ReadableStream<Uint8Array>,
  max: number,
): { stream: ReadableStream<Uint8Array>; exceeded: () => boolean } {
  let total = 0;
  let over = false;
  const stream = body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength;
        if (total > max) {
          over = true;
          throw new Error(`upload over ${max} bytes`);
        }
        controller.enqueue(chunk);
      },
    }),
  );
  return { stream, exceeded: () => over };
}
