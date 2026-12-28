import { isJsxNode } from "../jsx/is-jsx-node.js";
import type { ElementProps } from "../jsx/jsx.types.js";
import { createNameCache } from "../utils/create-name-cache.js";
import { handleRejection } from "../utils/handle-rejection.js";
import { isPromise } from "../utils/is-promise.js";
import { toText } from "../utils/to-text.js";
import { flushAndAwait, throwIfCancelled, type Writer } from "../utils/writer.js";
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
const getTagMarkup = createNameCache(/^[a-zA-Z][^\s"'<>/=&\x00-\x1f\x7f-\x9f]*$/, (tag) => ({
  start: `<${tag}`,
  close: `</${tag}>`,
  isVoid: VOID_TAGS.has(tag),
}));

/**
 * Renders a JSX element into the writer.
 * Runs synchronously as long as possible and only returns a promise once rendering
 * has to wait, e.g. for an async component, a promise or an async iterable.
 */
export function renderElement(
  this: any,
  jsxElement: JSX.Children | PromiseLike<JSX.Children>,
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
    throw new TypeError(
      `Invalid element type: got ${jsxElement.tag === null ? "null" : typeof jsxElement.tag}. ` +
        "Check for a missing import or default export.",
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
  // as a list of numbers, so fail instead. Only children are checked, since bytes are
  // common there (e.g. a `fetch()` body or a Node.js stream without an encoding).
  if (jsxElement instanceof Uint8Array) {
    throw new TypeError(
      "Bytes (a Uint8Array or Buffer) can't be rendered. " +
        "Decode them first, e.g. with `response.text()` or `new TextDecoderStream()`.",
    );
  }

  // Other iterables, e.g. a `Set`, a generator returned by a component or an iterator helper
  // like `iterator.map()`. Their items are read up front and rendered like an array.
  // Checked before the string form, so iterables with their own `toString` (e.g. a
  // `URLSearchParams` or an Immutable.js `List`) render their items, like in React.
  if (typeof (jsxElement as Iterable<unknown>)[Symbol.iterator] === "function") {
    return renderChildren.call(this, Array.from(jsxElement as Iterable<JSX.Element>), writer);
  }

  // Async iterables, e.g. an async generator component or a `ReadableStream`.
  if (typeof (jsxElement as AsyncIterable<unknown>)[Symbol.asyncIterator] === "function") {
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
 * The markup is valid in HTML and XML: a void tag (see VOID_TAGS) without children is
 * self-closed, e.g. `<br/>`, and every other tag is closed, so a void tag with children keeps
 * them, e.g. `<link>` in a feed. Children are rendered as they are, also the content of
 * `<pre>` or `<textarea>`.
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
  const markup = getTagMarkup(tag);
  if (markup === undefined) {
    return;
  }
  const start = markup.start + attributesToString(props);
  if (!children.length && markup.isVoid) {
    writer.buffer += `${start}/>`;
    return;
  }
  writer.buffer += `${start}>`;
  const pending = renderChildren.call(this, children, writer);
  if (isPromise(pending)) {
    return pending.then(() => {
      writer.buffer += markup.close;
    });
  }
  writer.buffer += markup.close;
}

/**
 * Returns the own children as an array. They are passed as written:
 * none, a single child (e.g. `0` or a `Set`) or an array.
 * Own children only, so `children` from a polluted `Object.prototype` isn't rendered
 * in every element without children.
 */
function getChildren(props: ElementProps): JSX.Element[] {
  const children = (
    Object.prototype.hasOwnProperty.call(props, "children") ? props.children : undefined
  ) as JSX.Children | undefined;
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
  // The cast drops a promise of a promise, which only exists in types: awaiting resolves both.
  return renderAwaitable.call(this, component.call(this, props) as JSX.Children, writer);
}

/**
 * Renders children in order. Stays sync until a child has to wait,
 * then continues the remaining children sequentially.
 */
function renderChildren(this: any, children: JSX.Element[], writer: Writer): void | Promise<void> {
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
      const pending = renderNested.call(this, child, writer);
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
  try {
    writer.flush();
  } catch (error) {
    // The stream reader cancelled before the first item (e.g. while the component that
    // returned the iterable was loading), so stop the source like `for await` does on `break`,
    // e.g. a `fetch()` body is cancelled instead of keeping its connection.
    await iterable[Symbol.asyncIterator]().return?.();
    throw error;
  }
  for await (const item of iterable) {
    // Promise items (e.g. from a `ReadableStream`) are awaited like in arrays.
    // An item that arrives after a cancel is rendered as well: that handles rejections of its
    // promises and stops a stream in it. Then flush() throws, so no more items are pulled.
    await renderAwaitable.call(this, item, writer);
    writer.flush();
  }
}

/**
 * Renders a nested element that may be a promise.
 * The markup so far is sent while the promise loads.
 */
function renderAwaitable(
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
function renderNested(this: any, jsxElement: JSX.Element, writer: Writer): void | Promise<void> {
  const $jsxToString = this.jsxToString;
  // Only functions count, so a `jsxToString` value inherited from a polluted `Object.prototype`
  // (e.g. a string from a naive deep merge of a request body) can't break every render.
  // The runtime's own `jsxToString` (e.g. in `{ jsxToString, user }`) renders the same
  // as no override, so it is skipped: that keeps streaming in chunks and avoids a nested render
  // per element.
  // After a cancel, the override isn't called anymore, like components. The default rendering
  // drops the element instead: it handles rejections of its promises and stops a stream in it.
  if (typeof $jsxToString !== "function" || $jsxToString === jsxToString || writer.cancelled) {
    return renderElement.call(this, jsxElement, writer);
  }
  // The override may drop an array or pass it on late, so its promises may reject before that.
  handleRejection(jsxElement);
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
