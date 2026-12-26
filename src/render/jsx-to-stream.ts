import { handleRejection } from "../utils/handle-rejection.js";
import { isPromise } from "../utils/is-promise.js";
import { cancelWriter, createStreamWriter, type Writer } from "../utils/writer.js";
import { renderElement } from "./render-element.js";

/**
 * Renders a JSX element to a stream of strings.
 * Markup rendered so far is sent as a chunk whenever rendering waits
 * (e.g. for an async component, a promise or an async iterable).
 *
 * @param this - Optional context passed to all components (e.g. `jsxToStream.call({}, jsx)`).
 *   Without one, the render gets a new empty object, so components can always write to `this`.
 * @param jsxElement - The JSX element to render, or a promise of it.
 * @return A stream of markup chunks. It errors if a component throws.
 */
export function jsxToStream(
  this: any,
  jsxElement: JSX.Children | PromiseLike<JSX.Children>,
): ReadableStream<string> {
  const context = this ?? {};

  // Set in `start`, which the stream calls right away (the controller only exists there).
  let writer: Writer;

  const source: UnderlyingDefaultSource<string> = {
    start(controller) {
      writer = createStreamWriter(controller);
      const done = () => {
        // The reader is gone, so the stream must not be written or closed anymore.
        if (writer.cancelled) {
          return;
        }
        writer.flush();
        controller.close();
      };
      const fail = (error: unknown) => {
        if (!writer.cancelled) {
          controller.error(error);
        }
      };
      try {
        const pending = renderElement.call(context, jsxElement, writer);
        if (isPromise(pending)) {
          pending.then(done, fail);
        } else {
          done();
        }
      } catch (error) {
        // Rejections of promises the render never got to must not crash Node, see jsxToString().
        handleRejection(jsxElement);
        fail(error);
      }
    },
    cancel() {
      cancelWriter(writer);
    },
  };

  return new ReadableStream<string>(source);
}
