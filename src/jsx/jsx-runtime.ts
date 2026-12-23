import { handleRejection } from "../utils/handle-rejection.js";
import { JSX_ASYNC_RUNTIME } from "./is-jsx-node.js";
import type { ElementChild, ElementProps } from "./jsx.types.js";

// `props` may be `null`, like in React, e.g. `createElement(Fragment, null, a, b)`.
export function createElement(
  tag: JSX.ElementType,
  props?: ElementProps | null,
  ...children: ElementChild[]
): JSX.Element {
  // Copy props without `key`, so the caller's object is never changed. `key` only identifies
  // list items in React and is never passed to components, like in React. Compiled JSX passes
  // it to jsx() as an argument, but calls createElement with `key` in props when it comes
  // after a spread (e.g. `<Row {...node} key={id} />`). jsx() doesn't check for `key`,
  // since that would slow down every element.
  const { key: _, ...$props } = props ?? {};
  if (children.length) {
    // Positional children replace props.children, like in React. Compiled JSX
    // calls createElement when `key` comes after a spread, so this keeps
    // `<Row {...node} key={id}>label</Row>` the same as without `key`.
    // A single child is passed as is, like compiled JSX passes it.
    $props.children = children.length === 1 ? children[0] : children;
  }
  return jsx(tag, $props);
}

/**
 * Creates the element and keeps the given props object without copying it,
 * since compiled JSX always creates a fresh object.
 */
export function jsx(tag: JSX.ElementType, props?: ElementProps, _key?: unknown): JSX.Element {
  props ??= {};

  // Children are passed to components as written, like in React and as TypeScript types them:
  // a single child as is (e.g. a string or a render prop), several children as an array,
  // and no `children` prop without children.

  // Promise props (children and component props) are only awaited
  // once earlier siblings have rendered, so they may reject before that.
  // Own props only, so values inherited from a polluted `Object.prototype` aren't walked
  // for every element.
  for (const key in props) {
    if (Object.prototype.hasOwnProperty.call(props, key)) {
      handleRejection(props[key]);
    }
  }

  // The cast pairs the runtime marker with the type-only marker in jsx.types.ts.
  return {
    [JSX_ASYNC_RUNTIME]: true,
    type: "tag",
    tag,
    props,
  } as unknown as JSX.Element;
}

/**
 * Marks a string as raw markup, which is rendered without escaping,
 * e.g. `{html("<!DOCTYPE html>")}`. Never pass untrusted input.
 * Anything that isn't a string (e.g. a stream) renders nothing.
 */
export function html(markup: string): JSX.Element {
  // The cast pairs the runtime marker with the type-only marker in jsx.types.ts.
  // An own `type` tells raw markup from elements, so an `html` key inherited
  // from a polluted `Object.prototype` can't turn elements into raw markup.
  return { [JSX_ASYNC_RUNTIME]: true, type: "html", html: markup } as unknown as JSX.Element;
}

export const jsxs = jsx;

// An empty tag name at runtime. Typed as a component, so TypeScript accepts children and `key`:
// `<Fragment key={id}>`, and `<>` with the classic runtime.
export const Fragment = "" as unknown as (props: { children?: unknown }) => JSX.Element;
