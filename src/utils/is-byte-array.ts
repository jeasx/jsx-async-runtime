/**
 * Checks for bytes, e.g. a `Buffer` from `readFile()` or a chunk of a `fetch()` body.
 * Bytes are iterable, but render as UTF-8 text instead of a list of numbers.
 *
 * Bytes from another realm (e.g. a `node:vm` context or a test runner's sandbox) fail
 * `instanceof`, so they are recognized by their type name instead. `ArrayBuffer.isView()`
 * checks for a real typed array, so an object with a fake `Symbol.toStringTag` doesn't count.
 * Other typed arrays (e.g. a `Uint16Array`) and a `DataView` have another type name.
 * `instanceof` comes first, so bytes of this realm (the common case) skip the other checks.
 */
export function isByteArray(value: unknown): value is Uint8Array {
  return (
    value instanceof Uint8Array ||
    (ArrayBuffer.isView(value) && (value as Uint8Array)[Symbol.toStringTag] === "Uint8Array")
  );
}
