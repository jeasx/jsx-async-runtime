import { handleRejection } from "../utils/handle-rejection.js";
import { isPromise } from "../utils/is-promise.js";
import { flushAndAwait, throwIfCancelled, type Writer } from "../utils/writer.js";
// Circular import: render-element.ts renders async iterables with this module. Safe, since
// neither module calls the other while loading, only while rendering.
import { renderNested } from "./render-element.js";

/** The progress of reading an async iterable. */
type IteratorState = {
  /** Set once the iterator is used up. */
  done: boolean;
  /** Set when the source itself failed, so it isn't asked to stop. */
  sourceFailed: boolean;
};

function createIteratorState(): IteratorState {
  return {
    done: false,
    sourceFailed: false,
  };
}

/**
 * Renders the next result of the iterator, or ends it once it is used up (`state.done`).
 * A promise item is awaited first, like a promise child, so it reaches a `this.jsxToString`
 * override resolved.
 */
function renderResult(
  this: any,
  result: IteratorResult<JSX.Element>,
  state: IteratorState,
  writer: Writer,
): void | Promise<void> {
  if (result.done) {
    state.done = true;
    return;
  }
  const item = result.value;
  if (isPromise(item)) {
    return flushAndAwait(writer, item).then((value) => renderNested.call(this, value, writer));
  }
  return renderNested.call(this, item, writer);
}

/**
 * Stops the iterator after rendering failed, unless the iterator itself failed.
 * Errors while stopping are ignored, so the original error wins. The iterator is stopped
 * without waiting for it, so the render error is reported right away.
 */
function stopIterator(iterator: AsyncIterator<unknown>, state: IteratorState): void {
  if (!state.sourceFailed) {
    try {
      // return() gives a promise, whose rejection must not crash Node.
      handleRejection(iterator.return?.());
    } catch {}
  }
}

/**
 * Reads a `ReadableStream` with its own reader instead of its async iterator. The iterator's
 * `return()` waits for a pending read, so a stalled source (e.g. a `fetch()` body whose server
 * stopped sending) would never be cancelled. `reader.cancel()` ends a pending read right away.
 */
function readStream(stream: ReadableStream<JSX.Element>): AsyncIterator<JSX.Element> {
  const reader = stream.getReader();
  return {
    next: async () => {
      let result: IteratorResult<JSX.Element>;
      try {
        result = (await reader.read()) as IteratorResult<JSX.Element>;
      } catch (error) {
        // The source failed, so the stream isn't stopped with return(). Give it back here,
        // like a stream's own async iterator does. Safe, since the failed read is settled.
        reader.releaseLock();
        throw error;
      }
      // Give the stream back once it is used up, like `for await` does.
      if (result.done) {
        reader.releaseLock();
      }
      return result;
    },
    return: async () => {
      try {
        await reader.cancel();
      } finally {
        // Give the stream back, like next() does once it is used up and like a stream's own
        // async iterator does. Also when the source's cancel fails. Safe once the cancel
        // settled, since no read is pending then.
        reader.releaseLock();
      }
      return { done: true, value: undefined };
    },
  };
}

/**
 * Renders the items of an async iterable in order.
 * The markup rendered so far is sent while waiting for each item, so items stream as they arrive.
 * When rendering fails or the stream is cancelled, the source is stopped like `for await` does
 * (e.g. an async generator runs its `finally` block and can close a database cursor).
 * An async generator waiting inside an `await` can't be interrupted: its `return()` runs
 * only once that `await` settles. A `ReadableStream` is cancelled right away (see readStream()).
 */
export async function renderAsyncIterable(
  this: any,
  iterable: AsyncIterable<JSX.Element>,
  writer: Writer,
): Promise<void> {
  const iterator =
    typeof ReadableStream === "function" && iterable instanceof ReadableStream
      ? readStream(iterable)
      : iterable[Symbol.asyncIterator]();
  const state = createIteratorState();
  const next = async () => {
    try {
      return await iterator.next();
    } catch (error) {
      state.sourceFailed = true;
      throw error;
    }
  };
  try {
    while (!state.done) {
      // Don't pull more items once the stream reader is gone.
      throwIfCancelled(writer);
      // When the stream reader cancels, the wait for a slow or endless source (e.g. a live feed)
      // ends at once, and the source is stopped below. `next` is passed uncalled, so the markup
      // so far is sent before the source is asked for its next item.
      const result = await flushAndAwait(writer, next);
      // Promise items (e.g. from a `ReadableStream`) are awaited like in arrays and sync iterables.
      const pending = renderResult.call(this, result, state, writer);
      if (isPromise(pending)) {
        await pending;
      }
    }
  } catch (error) {
    stopIterator(iterator, state);
    throw error;
  }
}
