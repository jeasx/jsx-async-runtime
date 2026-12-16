import { isJsxNode } from "../jsx/is-jsx-node.js";
import { createNameValidator } from "../utils/create-name-validator.js";
import { isPromise } from "../utils/is-promise.js";
import { toText } from "../utils/to-text.js";
import { escapeHTML } from "./escape-entities.js";

/**
 * Renders the attributes of a tag. A promise value fails the render with a `TypeError`.
 */
export function attributesToString(props: Record<string, unknown>): string {
  let result = "";
  for (const key in props) {
    // Skips keys inherited from a polluted `Object.prototype` (e.g. by a naive deep merge
    // of a request body elsewhere in the app), so they can't add attributes like `onmouseover`.
    // `Object.prototype.hasOwnProperty.call()` keeps V8's fast path for `for...in` loops (also
    // in the other modules). `Object.hasOwn()` loses it, and so does a module-level constant
    // once a bundler like esbuild turns it into a `var` (about 13% slower in the benchmark).
    if (!Object.prototype.hasOwnProperty.call(props, key) || !isAttribute(key)) {
      continue;
    }
    const str = attributeToString(key, props[key]);
    if (str !== "") {
      result += result !== "" ? ` ${str}` : str;
    }
  }
  return result;
}

// An attribute name must not be empty and
// must not contain characters that break the name.
const isValidAttributeName = createNameValidator(/^[^\s"'<>/=&\x00-\x1f\x7f-\x9f]+$/);

// Props that are never rendered as attributes: children, key and invalid names.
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
    // The promise is never awaited. Its rejection was handled when the element was created,
    // so it can't crash Node.
    throw new TypeError(
      "A promise can't be rendered as an attribute value. Await it in the component first, " +
        "e.g. `const src = await loadSrc();` and then `<img src={src} />`.",
    );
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
  }
  // Like children, only objects with their own string form (e.g. `Date`, `URL`) render it.
  // Bytes aren't checked, as they are rare here: a `Buffer` renders its UTF-8 text
  // and a `Uint8Array` its numbers, e.g. `104,105`.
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
