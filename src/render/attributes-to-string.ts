import { isJsxNode } from "../jsx/is-jsx-node.js";
import { createNameValidator } from "../utils/create-name-validator.js";
import { bytesError } from "../utils/bytes-error.js";
import { isPromise } from "../utils/is-promise.js";
import { toText } from "../utils/to-text.js";
import { escapeHTML } from "./escape-entities.js";

// Skips keys inherited from a polluted `Object.prototype` (e.g. by a naive deep merge
// of a request body elsewhere in the app), so they can't add attributes like `onmouseover`.
// A module-local `hasOwnProperty.call()` keeps V8's fast path for `for...in` loops,
// which `Object.hasOwn()` or an imported helper lose (about 7% slower in the benchmark).
const hasOwnProperty = Object.prototype.hasOwnProperty;

/**
 * Renders the attributes of a tag. A promise value fails the render with a `TypeError`,
 * see promiseError().
 */
export function attributesToString(props: Record<string, unknown>): string {
  let result = "";
  for (const key in props) {
    if (!hasOwnProperty.call(props, key) || !isAttribute(key)) {
      continue;
    }
    const str = attributeToString(key, props[key]);
    if (str !== "") {
      result += result !== "" ? ` ${str}` : str;
    }
  }
  return result;
}

/**
 * The error for a promise in an attribute, which is never awaited. Its rejection was handled
 * when the element was created, so it can't crash Node.
 */
function promiseError(): TypeError {
  return new TypeError(
    "A promise can't be rendered as an attribute value. Await it in the component first, " +
      "e.g. `const src = await loadSrc();` and then `<img src={src} />`.",
  );
}

// An attribute name must not be empty and
// must not contain characters that break the name.
const isValidAttributeName = createNameValidator(/^[^\s"'<>/=&\x00-\x1f\x7f-\x9f]+$/);

// Props that are never rendered (children, key, invalid names) are skipped, and never awaited.
function isAttribute(key: string): boolean {
  return key !== "children" && key !== "key" && isValidAttributeName(key);
}

function attributeToString(key: string, value: unknown): string {
  if (typeof value === "string") {
    return `${key}="${escapeHTML(value)}"`;
  }
  if (value === true) {
    return `${key}=""`;
  }
  if (rendersNothing(value)) {
    return "";
  }
  if (isPromise(value)) {
    throw promiseError();
  }
  if (typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);
    if (!prototype || prototype === Object.prototype || Array.isArray(value)) {
      // Nested values follow the rules of JSON.stringify (e.g. a nested BigInt throws).
      const json = JSON.stringify(value);
      // A `toJSON()` that returns `undefined` (or a function) gives no JSON, so render nothing
      // instead of `key="undefined"`.
      return json === undefined ? "" : `${key}="${escapeHTML(json)}"`;
    }
    // Bytes would render as a list of numbers (or decoded, for a `Buffer`), so fail
    // like bytes children do.
    if (value instanceof Uint8Array) {
      throw bytesError();
    }
  }
  // Like children, only objects with their own string form (e.g. `Date`, `URL`) render it.
  // Others (e.g. a `Map`, a `Set` or a class instance without `toString`) render nothing
  // instead of `[object Map]`.
  const text = toText(value);
  return text === undefined ? "" : `${key}="${escapeHTML(text)}"`;
}

/**
 * Checks for values that render nothing as attributes.
 */
function rendersNothing(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    value === false ||
    typeof value === "function" ||
    typeof value === "symbol" ||
    isJsxNode(value)
  );
}
