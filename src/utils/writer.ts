import { handleRejection } from "./handle-rejection.js";

/**
 * Receives the rendered markup. Markup is appended to `buffer`.
 * `flush` is called before rendering waits for a promise and whenever the buffer
 * reaches `chunkSize`, so a writer can send the markup rendered so far
 * (or ignore it to collect a string).
 * It returns a promise when rendering should pause until the reader catches up,
 * and `resume` ends that pause.
 *
 * String and stream writers have the same properties in the same order, so V8 gives them the same
 * hidden class and the renderer's property accesses stay fast when a process renders both.
 * Keep it that way when adding properties (e.g. `resume`, which only stream writers need).
 */
export type Writer = {
  buffer: string;
  /** Buffer length that triggers a flush between elements (`Infinity` to never flush early). */
  chunkSize: number;
  /**
   * Set when the stream reader cancels. Rendering stops at the next check (e.g. the next
   * component or item); a wait that is already pending isn't interrupted.
   */
  cancelled: boolean;
  /** Sends the markup rendered so far. */
  flush(): void | Promise<void>;
  /**
   * Ends the pause of a flush, so rendering continues. Called when the stream reader
   * wants more (the stream's `pull`) and by cancelWriter(). Writers that never pause do nothing.
   */
  resume(): void;
};

/**
 * Creates a writer that collects all markup in the buffer, nothing is sent early.
 */
export function createStringWriter(): Writer {
  return {
    buffer: "",
    chunkSize: Infinity,
    cancelled: false,
    flush() {},
    resume() {},
  };
}

/**
 * Creates the writer of a stream. `flush` sends the markup rendered so far as a chunk.
 * When the reader has enough queued markup (backpressure), it returns a promise,
 * so rendering pauses until `resume()` is called.
 */
export function createStreamWriter(
  controller: ReadableStreamDefaultController<string>,
  chunkSize: number,
): Writer {
  // Resolves the promise of the paused flush, if any. Rendering waits for one flush at a time.
  let endPause: (() => void) | undefined;
  const writer: Writer = {
    buffer: "",
    chunkSize,
    cancelled: false,
    flush() {
      throwIfCancelled(writer);
      enqueueBuffer(writer, controller);
      if ((controller.desiredSize ?? 1) <= 0) {
        return new Promise<void>((resolve) => {
          endPause = resolve;
        });
      }
    },
    resume() {
      endPause?.();
      endPause = undefined;
    },
  };
  return writer;
}

/**
 * Sends the markup rendered so far as one chunk of the stream. A chunk can be larger than
 * `chunkSize`, e.g. for a single large text child or big `html()` markup. Strings are never cut,
 * so a chunk never ends in half a character (e.g. an emoji stored as a surrogate pair).
 */
export function enqueueBuffer(
  writer: Writer,
  controller: ReadableStreamDefaultController<string>,
): void {
  if (writer.buffer !== "") {
    controller.enqueue(writer.buffer);
    writer.buffer = "";
  }
}

/**
 * Marks the writer as cancelled when the stream reader is gone: drops the unsent markup
 * and ends a pause, so rendering stops at its next check (e.g. the next component).
 */
export function cancelWriter(writer: Writer): void {
  writer.cancelled = true;
  writer.buffer = "";
  writer.resume();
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
 * Sends the markup early once the buffer reaches `chunkSize`, so large sync markup streams.
 * Returns a promise when rendering should pause until the reader catches up.
 */
export function flushIfFull(writer: Writer): void | Promise<void> {
  if (writer.buffer.length >= writer.chunkSize) {
    return writer.flush();
  }
}

/**
 * Sends the markup rendered so far, then waits for `value`
 * and (when the stream reader is behind) for the reader to catch up.
 * Both are awaited together, so a rejection of `value` is handled right away.
 */
export function flushAndAwait<T>(writer: Writer, value: PromiseLike<T>): Promise<T> {
  let ready: void | Promise<void>;
  try {
    ready = writer.flush();
  } catch (error) {
    // The flush failed (e.g. the stream was cancelled), so `value` is never awaited.
    handleRejection(value);
    throw error;
  }
  if (!ready) {
    return Promise.resolve(value);
  }
  return Promise.all([value, ready]).then(([$value]) => $value);
}
