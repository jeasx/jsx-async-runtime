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
  /** Set when the stream reader cancels; rendering stops at the next component. */
  cancelled: boolean;
  /**
   * Rejects the pending waits (e.g. for a promise child or the next item of an async iterable)
   * when the stream reader cancels, so a slow or endless wait doesn't keep the render going.
   * Each wait adds its reject function and removes it once settled.
   * Only stream writers have it.
   */
  waits: Set<(error: Error) => void> | undefined;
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
  // `waits` is set, so it isn't inherited from a polluted `Object.prototype`.
  return {
    buffer: "",
    chunkSize: Infinity,
    cancelled: false,
    waits: undefined,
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
    waits: new Set(),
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
 * The error that ends rendering when the stream reader cancels.
 */
function cancelledError(): Error {
  return new Error("Stream cancelled");
}

/**
 * Marks the writer as cancelled when the stream reader is gone: drops the unsent markup,
 * ends a pause and rejects the pending waits (for promises and async iterables),
 * so rendering stops right away.
 */
export function cancelWriter(writer: Writer): void {
  writer.cancelled = true;
  writer.buffer = "";
  // Let a paused render continue, so it stops at its next check (e.g. the next component).
  writer.resume();
  const waits = writer.waits;
  if (waits) {
    const error = cancelledError();
    for (const reject of waits) {
      reject(error);
    }
    waits.clear();
  }
}

/**
 * Throws when the stream reader cancelled, so rendering stops before doing more work.
 */
export function throwIfCancelled(writer: Pick<Writer, "cancelled">): void {
  if (writer.cancelled) {
    throw cancelledError();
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
 * `value` may be a function that starts the work, called only after the flush, so the markup
 * so far is sent before e.g. the next item of a source is requested.
 * Both are awaited together, so a rejection of `value` is handled right away.
 * When the stream reader cancels, the wait rejects at once instead of waiting for `value`.
 */
export function flushAndAwait<T>(
  writer: Writer,
  value: PromiseLike<T> | (() => PromiseLike<T>),
): Promise<T> {
  let ready: void | Promise<void>;
  try {
    ready = writer.flush();
  } catch (error) {
    // The flush failed (e.g. the stream was cancelled), so `value` is never awaited.
    // A function is never called then, so there is nothing to handle.
    if (typeof value !== "function") {
      handleRejection(value);
    }
    throw error;
  }
  const waiting = untilCancelled(writer, typeof value === "function" ? value() : value);
  if (!ready) {
    return waiting;
  }
  return Promise.all([waiting, ready]).then(([$value]) => $value);
}

/**
 * Waits for `value`, but rejects as soon as the stream reader cancels.
 * Its reject function is kept in `writer.waits` only while waiting, so long renders
 * (e.g. an endless async iterable) don't pile up listeners.
 * A later rejection of `value` is still handled, so it can't crash Node.
 */
function untilCancelled<T>(writer: Writer, value: PromiseLike<T>): Promise<T> {
  const waits = writer.waits;
  if (!waits) {
    return Promise.resolve(value);
  }
  return new Promise<T>((resolve, reject) => {
    waits.add(reject);
    Promise.resolve(value).then(
      ($value) => {
        waits.delete(reject);
        resolve($value);
      },
      (error) => {
        waits.delete(reject);
        reject(error);
      },
    );
  });
}
