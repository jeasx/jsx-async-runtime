import { isJsxNode } from "../jsx/is-jsx-node.js";

// Skips keys inherited from a polluted `Object.prototype`. Module-local for V8's fast path,
// see attributes-to-string.ts.
const hasOwnProperty = Object.prototype.hasOwnProperty;

// How many levels of nested arrays are walked, e.g. children like `[<Header />, ids.map(load)]`
// or a component that returns `[<Slow />, [[promise]]]`. Bounds the walk, so an array that
// contains itself ends without a `seen` set.
const MAX_ARRAY_DEPTH = 3;

/**
 * Promises start before rendering gets to them and may reject in the meantime.
 * Marks such a rejection as handled, so Node doesn't crash with an unhandled rejection.
 * Whoever awaits the promise later (the renderer or a component) still gets the error.
 *
 * Covers a promise passed as is, promises in an array (from `start` on) and in the arrays
 * nested in it, e.g. children like `{[<Header />, ids.map(loadItem)]}`, and promises that are
 * values of a plain object, e.g. a prop like `data={{ user: loadUser() }}`. Promises nested
 * deeper in objects, in objects inside arrays, or in a `Set` or `Map` aren't looked for,
 * so passing large data (e.g. rows) to many elements stays cheap.
 */
export function handleRejection(value: unknown, start = 0): void {
  if (typeof value !== "object" || value === null) {
    return;
  }
  // Checked from cheap to costly, since this runs for every prop of every element.
  if (value instanceof Promise) {
    ignoreRejection(value);
  } else if (Array.isArray(value)) {
    handleArray(value, start, MAX_ARRAY_DEPTH);
  } else if (!isJsxNode(value) && isPlainObject(value)) {
    // Elements are skipped, since their props were handled when they were created.
    handleObject(value as Record<string, unknown>);
  }
}

function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Handles the promises in an array, and in the arrays nested in it (`depth` levels). */
function handleArray(array: unknown[], start: number, depth: number): void {
  for (let index = start; index < array.length; index++) {
    const item = array[index];
    if (item instanceof Promise) {
      ignoreRejection(item);
    } else if (depth > 1 && Array.isArray(item)) {
      handleArray(item, 0, depth - 1);
    }
  }
}

/** Handles the promises that are own values of a plain object. */
function handleObject(record: Record<string, unknown>): void {
  for (const key in record) {
    if (hasOwnProperty.call(record, key)) {
      const item = record[key];
      if (item instanceof Promise) {
        ignoreRejection(item);
      }
    }
  }
}

// Deliberately `instanceof Promise`, not isPromise(): only native promises report unhandled
// rejections, and calling then() on other thenables can start work early (e.g. a lazy query builder).
function ignoreRejection(promise: Promise<unknown>): void {
  promise.then(undefined, noOp);
}

// The rejection handler of ignoreRejection(): the error is reported by whoever awaits the promise.
function noOp(): void {}
