import { handleRejection } from "../utils/handle-rejection.js";
import { isPromise } from "../utils/is-promise.js";
import { resolveContext } from "../utils/resolve-context.js";
import { createStringWriter, getStreamWriter } from "../utils/writer.js";
import { renderElement } from "./render-element.js";

/**
 * Renders a JSX element to a string.
 * Runs synchronously as long as possible and only returns a promise once rendering
 * has to wait, e.g. for an async component, a promise or an async iterable.
 *
 * @param this - Optional context passed to all components (e.g. `jsxToString.call({}, jsx)`).
 *   Without one, the render gets a new empty object, so components can always write to `this`.
 * @param jsxElement - The JSX element to render, or a promise of it.
 * @return The rendered markup, or a promise of it when rendering had to wait.
 */
export function jsxToString(
  this: any,
  jsxElement: JSX.Element | PromiseLike<JSX.Element>,
): string | Promise<string> {
  try {
    const context = resolveContext(this);
    const writer = createStringWriter(getStreamWriter(context));
    const pending = renderElement.call(context, jsxElement, writer);
    return isPromise(pending) ? pending.then(() => writer.buffer) : writer.buffer;
  } catch (error) {
    // A promise passed in may not have been awaited, so its rejection must not crash Node.
    handleRejection(jsxElement);
    // Report errors the same way, whether rendering was sync or async.
    return Promise.reject(error);
  }
}
