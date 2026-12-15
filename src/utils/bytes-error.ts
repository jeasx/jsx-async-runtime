/**
 * The error for bytes (e.g. a `Buffer` or a chunk of a `fetch()` body), which aren't rendered.
 * They would render as a list of numbers, so the render fails instead.
 */
export function bytesError(): TypeError {
  return new TypeError(
    "Bytes (e.g. a Uint8Array or Buffer) can't be rendered. Decode them to a string first, " +
      'e.g. with `await response.text()`, `buffer.toString("utf8")` or ' +
      "`stream.pipeThrough(new TextDecoderStream())`.",
  );
}
