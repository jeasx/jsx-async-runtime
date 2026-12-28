import { isJsxNode } from "../jsx/is-jsx-node.js";
import { createNameCache } from "../utils/create-name-cache.js";
import { isPromise } from "../utils/is-promise.js";
import { toText } from "../utils/to-text.js";
import { escapeHTML } from "./escape-entities.js";

/**
 * Renders the attributes of a tag, each with a leading space, e.g. ` id="a" hidden=""`.
 * A promise value fails the render with a `TypeError`.
 */
export function attributesToString(props: Record<string, unknown>): string {
  let result = "";
  for (const key in props) {
    // Skips keys inherited from a polluted `Object.prototype` (e.g. by a naive deep merge
    // of a request body elsewhere in the app), so they can't add attributes like `onmouseover`.
    // `Object.prototype.hasOwnProperty.call()` keeps V8's fast path for `for...in` loops (also
    // in the other modules). `Object.hasOwn()` loses it, and so does a module-level constant
    // once a bundler like esbuild turns it into a `var` (about 13% slower in the benchmark).
    // `children` and `key` are props, but never attributes.
    if (!Object.prototype.hasOwnProperty.call(props, key) || key === "children" || key === "key") {
      continue;
    }
    const start = getAttributeStart(key);
    if (start === undefined) {
      continue;
    }
    const value = attributeValueToString(key, props[key]);
    if (value !== undefined) {
      result += start + value + '"';
    }
  }
  return result;
}

// An attribute name must not be empty and
// must not contain characters that break the name.
const getAttributeStart = createNameCache(
  /^[^\s"'<>/=&\x00-\x1f\x7f-\x9f]+$/,
  (key) => ` ${key}="`,
);

// Returns the escaped value of an attribute, or `undefined` if the attribute renders nothing.
function attributeValueToString(key: string, value: unknown): string | undefined {
  if (typeof value === "string") {
    return escapeHTML(value);
  }
  if (value === true) {
    return "";
  }
  if (rendersNothing(value)) {
    return undefined;
  }
  if (isPromise(value)) {
    // The promise is never awaited. Its rejection was handled when the element was created,
    // so it can't crash Node.
    throw new TypeError(`Attribute "${key}" is a promise. Await it in the component first.`);
  }
  if (typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);
    if (!prototype || prototype === Object.prototype || Array.isArray(value)) {
      // Nested values follow the rules of JSON.stringify (e.g. a nested BigInt throws).
      const json = JSON.stringify(value);
      // A `toJSON()` that returns `undefined` (or a function) gives no JSON, so render nothing
      // instead of `key="undefined"`.
      return json === undefined ? undefined : escapeHTML(json);
    }
  }
  // Like children, only objects with their own string form (e.g. `Date`, `URL`) render it.
  // Bytes aren't checked, as they are rare here: a `Buffer` renders its UTF-8 text
  // and a `Uint8Array` its numbers, e.g. `104,105`.
  // Others (e.g. a `Map`, a `Set` or a class instance without `toString`) render nothing
  // instead of `[object Map]`.
  const text = toText(value);
  return text === undefined ? undefined : escapeHTML(text);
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
