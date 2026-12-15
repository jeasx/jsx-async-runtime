import { isJsxNode } from "../jsx/is-jsx-node.js";
import type { ElementProps } from "../jsx/jsx.types.js";
import { createNameValidator } from "../utils/create-name-validator.js";
import { getOwnChildren } from "../utils/get-own-children.js";
import { handleRejection } from "../utils/handle-rejection.js";
import { isAsyncIterable } from "../utils/is-async-iterable.js";
import { bytesError } from "../utils/bytes-error.js";
import { isIterable } from "../utils/is-iterable.js";
import { isPromise } from "../utils/is-promise.js";
import { toText } from "../utils/to-text.js";
import { flushAndAwait, flushIfFull, throwIfCancelled, type Writer } from "../utils/writer.js";
import { attributesToString } from "./attributes-to-string.js";
import { escapeHTML } from "./escape-entities.js";
// Circular import: only used while rendering, never while loading.
import { jsxToString } from "./jsx-to-string.js";

// Void tags in HTML: without children they are self-closed (e.g. `<br/>`), which is valid
// in HTML and XML. Other tags without children get a closing tag, since the HTML parser
// reads `<div/>` as a start tag. Only lowercase names count, as written in JSX
// (e.g. `BR` from a DOM's `tagName` gets a closing tag).
const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

// A tag must start with an ASCII letter and must not contain characters
// that end the tag name or break the markup.
const isValidTagName = createNameValidator(/^[a-zA-Z][^\s"'<>/=&\x00-\x1f\x7f-\x9f]*$/);

/**
 * Renders a JSX element into the writer.
 * Runs synchronously as long as possible and only returns a promise once rendering
 * has to wait, e.g. for an async component, a promise or an async iterable.
 */
export function renderElement(
  this: any,
  jsxElement: JSX.Element | PromiseLike<JSX.Element>,
  writer: Writer,
): void | Promise<void> {
  switch (typeof jsxElement) {
    case "string":
      writer.buffer += escapeHTML(jsxElement);
      return;
    case "bigint":
    case "number":
      writer.buffer += String(jsxElement);
      return;
    case "boolean":
    case "function":
    case "symbol":
    case "undefined":
      return;
  }

  if (jsxElement === null) {
    return;
  }

  // Elements are the most common objects, so they are checked first and skip the checks below.
  // Only nodes created by jsx(), createElement() or html() are rendered as markup.
  if (isJsxNode(jsxElement)) {
    // Raw markup from html(). Checked by its own `type`, since `html` could be inherited
    // from a polluted `Object.prototype` and would turn every element into raw markup.
    if (jsxElement.type === "html") {
      // Non-strings (e.g. from untyped code) render nothing.
      if (typeof jsxElement.html === "string") {
        writer.buffer += jsxElement.html;
      }
      return;
    }

    if (typeof jsxElement.tag === "string") {
      return renderTagElement.call(this, jsxElement.tag, jsxElement.props, writer);
    }

    if (typeof jsxElement.tag === "function") {
      return renderComponent.call(this, jsxElement.tag, jsxElement.props, writer);
    }

    // Any other tag is a mistake, e.g. `undefined` from a missing import, so fail like React does.
    // The render error handling cancels the streams in the children, which are never rendered.
    throw new TypeError(
      `Invalid element type: expected a tag name or a component, got ${jsxElement.tag === null ? "null" : typeof jsxElement.tag}. ` +
        "Check for a missing import or a wrong default export.",
    );
  }

  if (isPromise(jsxElement)) {
    return flushAndAwait(writer, jsxElement).then((element) =>
      renderElement.call(this, element, writer),
    );
  }

  if (Array.isArray(jsxElement)) {
    return renderChildren.call(this, jsxElement, writer);
  }

  // Bytes (e.g. a `Buffer` or a chunk of a `fetch()` body) are iterable, but would render
  // as a list of numbers, so fail instead.
  if (jsxElement instanceof Uint8Array) {
    throw bytesError();
  }

  // Other iterables, e.g. a `Set` or a generator returned by a component. Their items are
  // read up front and rendered like an array. Checked before the string form, so iterables
  // with their own `toString` (e.g. a `URLSearchParams` or an Immutable.js `List`) render
  // their items, like in React.
  if (isIterable(jsxElement)) {
    return renderChildren.call(this, Array.from(jsxElement) as JSX.Element[], writer);
  }

  // Async iterables, e.g. an async generator component or a `ReadableStream`.
  if (isAsyncIterable(jsxElement)) {
    return renderAsyncIterable.call(this, jsxElement as AsyncIterable<JSX.Element>, writer);
  }

  // Other objects aren't elements: look-alikes, e.g. from JSON.parse() or a database record,
  // render nothing, so user data can't inject markup. Objects with their own string form
  // (e.g. `Date`, `URL`, `Error`) render it, escaped like text. Plain objects render nothing
  // instead of "[object Object]".
  const text = toText(jsxElement);
  if (text !== undefined) {
    writer.buffer += escapeHTML(text);
  }
}

/**
 * Renders an element with a tag name, e.g. `<div>`, or a fragment (empty tag name).
 */
function renderTagElement(
  this: any,
  tag: string,
  props: ElementProps,
  writer: Writer,
): void | Promise<void> {
  const children = getChildren(props);
  if (tag === "") {
    return renderChildren.call(this, children, writer);
  }
  if (!isValidTagName(tag)) {
    return;
  }
  return renderTag.call(this, tag, attributesToString(props), children, writer);
}

/**
 * Returns the own children as an array. They are passed as written:
 * none, a single child (e.g. `0` or a `Set`) or an array.
 */
function getChildren(props: ElementProps): JSX.Element[] {
  const children = getOwnChildren(props) as JSX.Children | undefined;
  return children == null ? [] : Array.isArray(children) ? children : [children as JSX.Element];
}

/**
 * Calls a component and renders what it returned.
 */
function renderComponent(
  this: any,
  component: Exclude<JSX.ElementType, string>,
  props: ElementProps,
  writer: Writer,
): void | Promise<void> {
  // Don't call more components once the stream reader is gone.
  throwIfCancelled(writer);
  return renderAwaitable.call(this, component.call(this, props), writer);
}

/**
 * Writes a tag with its rendered attributes and children. The markup is valid in HTML and
 * XML: a void tag (see VOID_TAGS) without children is self-closed, e.g. `<br/>`, and every
 * other tag is closed, so a void tag with children keeps them, e.g. `<link>` in a feed.
 * Children are rendered as they are, also the content of `<pre>` or `<textarea>`.
 */
function renderTag(
  this: any,
  tag: string,
  attributes: string,
  children: JSX.Element[],
  writer: Writer,
): void | Promise<void> {
  const start = attributes.length ? `<${tag} ${attributes}` : `<${tag}`;
  if (!children.length && VOID_TAGS.has(tag)) {
    writer.buffer += `${start}/>`;
    return;
  }
  writer.buffer += `${start}>`;
  const closeTag = `</${tag}>`;
  const pending = renderChildren.call(this, children, writer);
  if (isPromise(pending)) {
    return pending.then(() => {
      writer.buffer += closeTag;
    });
  }
  writer.buffer += closeTag;
}

/**
 * Renders children in order. Stays sync until a child has to wait,
 * then continues the remaining children sequentially.
 */
export function renderChildren(
  this: any,
  children: JSX.Element[],
  writer: Writer,
): void | Promise<void> {
  let i = 0;
  try {
    for (; i < children.length; i++) {
      const child = children[i]!;
      if (isPromise(child)) {
        // Rendering won't get to the later children right away.
        handleRejection(children, i + 1);
        // Continues with this child, which renderChildrenAsync() awaits right away.
        return renderChildrenAsync.call(this, children, i - 1, undefined, writer);
      }
      // Send large sync markup early; continue async if the reader is behind.
      const pending = renderNested.call(this, child, writer) || flushIfFull(writer);
      if (isPromise(pending)) {
        handleRejection(children, i + 1);
        return renderChildrenAsync.call(this, children, i, pending, writer);
      }
    }
  } catch (error) {
    // Rendering won't get to the later children at all.
    handleRejection(children, i + 1);
    throw error;
  }
}

/**
 * Continues rendering the children after the child at `index`, once `pendingChild`
 * (the rendering of that child, if any) is done.
 */
async function renderChildrenAsync(
  this: any,
  children: JSX.Element[],
  index: number,
  pendingChild: void | Promise<void>,
  writer: Writer,
): Promise<void> {
  // The rejections of the later children were handled before, see renderChildren().
  if (pendingChild) {
    await pendingChild;
  }
  while (++index < children.length) {
    const child = children[index]!;
    const element = isPromise(child) ? await flushAndAwait(writer, child) : child;
    // Only wait when the child has to, so sync siblings don't cost extra microtasks.
    const pending = renderNested.call(this, element, writer);
    if (isPromise(pending)) {
      await pending;
    }
    const flushed = flushIfFull(writer);
    if (flushed) {
      await flushed;
    }
  }
}

/**
 * Renders the items of an async iterable in order, e.g. an async generator or a `ReadableStream`.
 * The markup rendered so far is sent before each item is requested, so items stream as they
 * arrive. When rendering fails or the stream reader cancels, `for await` stops the source
 * (e.g. an async generator runs its `finally` block, a `ReadableStream` is cancelled).
 * A cancel takes effect once the pending item arrives: the wait for it isn't interrupted.
 */
async function renderAsyncIterable(
  this: any,
  iterable: AsyncIterable<JSX.Element>,
  writer: Writer,
): Promise<void> {
  await writer.flush();
  for await (const item of iterable) {
    // Don't render or pull more items once the stream reader is gone.
    throwIfCancelled(writer);
    // Promise items (e.g. from a `ReadableStream`) are awaited like in arrays.
    await renderAwaitable.call(this, item, writer);
    await writer.flush();
  }
}

/**
 * Renders a nested element that may be a promise.
 * The markup so far is sent while the promise loads.
 */
export function renderAwaitable(
  this: any,
  value: JSX.Element | PromiseLike<JSX.Element>,
  writer: Writer,
): void | Promise<void> {
  if (isPromise(value)) {
    return flushAndAwait(writer, value).then(($value) => renderNested.call(this, $value, writer));
  }
  return renderNested.call(this, value, writer);
}

/**
 * Renders a nested element, honoring a `this.jsxToString` override.
 * Callers await promises first (see renderAwaitable()), so the override never gets one.
 * See writeOverrideResult() for how its result is rendered.
 */
export function renderNested(
  this: any,
  jsxElement: JSX.Element,
  writer: Writer,
): void | Promise<void> {
  const $jsxToString = this?.jsxToString;
  // Only functions count, so a `jsxToString` value inherited from a polluted `Object.prototype`
  // (e.g. a string from a naive deep merge of a request body) can't break every render.
  // The runtime's own `jsxToString` (e.g. in `{ jsxToString, user }`) renders the same
  // as no override, so it is skipped: that keeps streaming in chunks and avoids a nested render
  // per element.
  if (typeof $jsxToString !== "function" || $jsxToString === jsxToString) {
    return renderElement.call(this, jsxElement, writer);
  }
  const result = $jsxToString.call(this, jsxElement);
  if (isPromise(result)) {
    return flushAndAwait(writer, result).then(($result) =>
      writeOverrideResult.call(this, $result, writer),
    );
  }
  return writeOverrideResult.call(this, result, writer);
}

/**
 * Writes what a `this.jsxToString` override returned. A string is markup and is written as is.
 * Anything else renders like a child instead of `[object Object]`: an element (e.g. a replacement)
 * as markup, a number as text, and `undefined`, `null` and `false` as nothing, so `return;` drops
 * an element. Like `jsxToString.call(this, result)`, the override applies to its children,
 * but not to the result itself, so returning the given element doesn't loop.
 */
function writeOverrideResult(this: any, result: unknown, writer: Writer): void | Promise<void> {
  if (typeof result === "string") {
    writer.buffer += result;
    return;
  }
  return renderElement.call(this, result as JSX.Element, writer);
}
