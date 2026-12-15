import { handleRejection } from "./handle-rejection.js";

/**
 * Receives the rendered markup. Markup is appended to `buffer`.
 * `flush` is called before rendering waits (e.g. for a promise or the next item of an
 * async iterable), so a stream writer can send the markup rendered so far.
 * A string writer ignores it and collects all markup.
 *
 * String and stream writers have the same properties in the same order, so V8 gives them the same
 * hidden class and the renderer's property accesses stay fast when a process renders both.
 * Keep it that way when adding properties.
 */
export type Writer = {
  buffer: string;
  /**
   * Set when the stream reader cancels. Rendering stops at the next check (e.g. the next
   * component or item); a wait that is already pending isn't interrupted.
   */
  cancelled: boolean;
  /** Sends the markup rendered so far. */
  flush(): void;
};

/**
 * Creates a writer that collects all markup in the buffer, nothing is sent early.
 */
export function createStringWriter(): Writer {
  return {
    buffer: "",
    cancelled: false,
    flush() {},
  };
}

/**
 * Creates the writer of a stream. `flush` sends the markup rendered so far as one chunk.
 * Strings are never cut, so a chunk never ends in half a character (e.g. an emoji stored
 * as a surrogate pair).
 */
export function createStreamWriter(controller: ReadableStreamDefaultController<string>): Writer {
  const writer: Writer = {
    buffer: "",
    cancelled: false,
    flush() {
      throwIfCancelled(writer);
      if (writer.buffer !== "") {
        controller.enqueue(writer.buffer);
        writer.buffer = "";
      }
    },
  };
  return writer;
}

/**
 * Marks the writer as cancelled when the stream reader is gone and drops the unsent markup,
 * so rendering stops at its next check (e.g. the next component).
 */
export function cancelWriter(writer: Writer): void {
  writer.cancelled = true;
  writer.buffer = "";
}

/**
 * Throws when the stream reader cancelled, so rendering stops before doing more work.
 */
export function throwIfCancelled(writer: Pick<Writer, "cancelled">): void {
  if (writer.cancelled) {
    throw new Error("Stream cancelled");
  }
}

/**
 * Sends the markup rendered so far, then waits for `value`.
 */
export function flushAndAwait<T>(writer: Writer, value: PromiseLike<T>): Promise<T> {
  try {
    writer.flush();
  } catch (error) {
    // The flush failed (e.g. the stream was cancelled), so `value` is never awaited.
    handleRejection(value);
    throw error;
  }
  return Promise.resolve(value);
}
