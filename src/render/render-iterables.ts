import { html } from "../jsx/jsx-runtime.js";
import { cancelUnreadStreams } from "../utils/cancel-unread-streams.js";
import { type ByteDecoding, decodeItem, finishDecoding } from "../utils/decode-bytes.js";
import { handleRejection } from "../utils/handle-rejection.js";
import { isByteArray } from "../utils/is-byte-array.js";
import { isPromise } from "../utils/is-promise.js";
import { flushAndAwait, flushIfFull, throwIfCancelled, type Writer } from "../utils/writer.js";
// Circular import: render-element.ts renders iterables with this module. Safe, since
// neither module calls the other while loading, only while rendering.
import {
  finishSequence,
  renderChildren,
  renderNested,
  renderSequenceItem,
} from "./render-element.js";

// Iterators of the built-in collections (arrays, typed arrays, `Map` and `Set`), whose items
// already exist, so reading them up front costs no extra work and lets early promise rejections
// in them be handled like in an array.
const EAGER_ITERATORS = new Set(["Array Iterator", "Map Iterator", "Set Iterator"]);

// How many items of an iterable are rendered before a stream render waits for the event loop
// (a power of two, see shouldYield()).
// Without it, an endless iterable whose items render nothing (so nothing flushes or awaits), or
// whose reader keeps up in microtasks, would starve timers, and a cancel could never get through.
const YIELD_INTERVAL = 1024;

/**
 * Checks whether the render should wait for the event loop after `count` items.
 * Only in a stream (`waits` is set, also for its nested string writers): a cancel can't happen in
 * a plain `jsxToString`, so it stays sync.
 */
function shouldYield(writer: Writer, count: number): boolean {
  return (count & (YIELD_INTERVAL - 1)) === 0 && writer.waits !== undefined;
}

/** Waits for the event loop once, so pending timers (e.g. a reader's cancel) can run. */
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    const scope = globalThis as { setImmediate?: (callback: () => void) => unknown };
    if (typeof scope.setImmediate === "function") {
      scope.setImmediate(resolve);
    } else if (typeof setTimeout === "function") {
      setTimeout(resolve, 0);
    } else {
      resolve();
    }
  });
}

/** The progress of reading a lazy iterator or an async iterable. */
type IteratorState = ByteDecoding & {
  /** Set once the iterator is used up. */
  done: boolean;
  /** Set when the source itself failed, so it isn't asked to stop. */
  sourceFailed: boolean;
  /** The item being rendered, so its unread streams can be cancelled when it fails. */
  item: JSX.Element;
  /** Set for a stream of raw markup from html(), whose chunks aren't escaped. */
  raw: boolean;
};

function createIteratorState(raw = false): IteratorState {
  return {
    done: false,
    sourceFailed: false,
    item: undefined,
    decoder: undefined,
    raw,
  };
}

/**
 * Renders a chunk of a raw markup stream from html(): strings as is, bytes decoded as UTF-8
 * (a character split between two chunks is decoded correctly). Each chunk reaches a
 * `this.jsxToString` override as `html()` markup. Other chunks aren't markup and render nothing.
 */
function renderRawChunk(
  this: any,
  chunk: unknown,
  state: IteratorState,
  writer: Writer,
): void | Promise<void> {
  let markup: string;
  if (isByteArray(chunk)) {
    markup = decodeItem(state, chunk);
  } else {
    // A cut-off character before a string chunk renders as "�", like in other sequences.
    markup = finishDecoding(state) + (typeof chunk === "string" ? chunk : "");
  }
  if (markup !== "") {
    return renderNested.call(this, html(markup), writer);
  }
}

/**
 * Renders the next result of the iterator, or ends it once it is used up (`state.done`).
 * A promise item is awaited first, like a promise child, so it reaches a `this.jsxToString`
 * override resolved, and bytes it resolves to continue the bytes before it.
 */
function renderResult(
  this: any,
  result: IteratorResult<JSX.Element>,
  state: IteratorState,
  writer: Writer,
): void | Promise<void> {
  const renderItem = state.raw ? renderRawChunk : renderSequenceItem;
  if (result.done) {
    state.done = true;
    state.item = undefined;
    return state.raw
      ? renderRawChunk.call(this, undefined, state, writer)
      : finishSequence.call(this, state, writer);
  }
  const item = result.value;
  state.item = item;
  if (isPromise(item)) {
    return flushAndAwait(writer, item).then((value) => {
      state.item = value;
      return renderItem.call(this, value, state, writer);
    });
  }
  return renderItem.call(this, item, state, writer);
}

/**
 * Renders an iterable other than an array or bytes, e.g. a `Set` or a generator.
 * Built-in collections (e.g. a `Set` or `map.values()`) already hold their items, which may
 * include promises that reject early, so they are rendered like an array. Everything else
 * (e.g. a generator, `iterator.map()` or an object with a `*[Symbol.iterator]()` method)
 * may be lazy, so it is read item by item: a long one streams without being held in memory,
 * and an endless one can be stopped by a cancel.
 */
export function renderIterable(
  this: any,
  iterable: Iterable<unknown>,
  writer: Writer,
): void | Promise<void> {
  const iterator = iterable[Symbol.iterator]();
  if (EAGER_ITERATORS.has((iterator as any)[Symbol.toStringTag])) {
    return renderChildren.call(this, toArray(iterator), writer);
  }
  return renderIterator.call(this, iterator as Iterator<JSX.Element>, writer);
}

/**
 * Reads the rest of an iterator into an array.
 * Works for iterators that aren't iterable themselves, unlike `Array.from()`.
 */
function toArray(iterator: Iterator<unknown>): JSX.Element[] {
  const items: JSX.Element[] = [];
  for (let result = iterator.next(); !result.done; result = iterator.next()) {
    items.push(result.value as JSX.Element);
  }
  return items;
}

/**
 * Renders the items of a lazy iterator (e.g. a generator) in order, reading one item at a time.
 * Stays sync until an item has to wait, then continues async. Large sync markup is flushed
 * as it piles up, so `jsxToStream` sends it early and pauses the iterator while the reader is behind.
 * When rendering fails or the stream is cancelled, the iterator is stopped like `for...of` does
 * (e.g. a generator runs its `finally` block).
 */
function renderIterator(
  this: any,
  iterator: Iterator<JSX.Element>,
  writer: Writer,
): void | Promise<void> {
  const state = createIteratorState();
  try {
    let count = 0;
    while (!state.done) {
      // Send large sync markup early; continue async if the reader is behind.
      let pending = renderNextItem.call(this, iterator, state, writer) || flushIfFull(writer);
      if (!isPromise(pending) && !state.done && shouldYield(writer, ++count)) {
        pending = yieldToEventLoop();
      }
      if (isPromise(pending)) {
        return renderIteratorAsync.call(this, iterator, state, pending, writer);
      }
    }
  } catch (error) {
    stopIterator(iterator, state, error);
    throw error;
  }
}

/**
 * Continues rendering the iterator once the current item (`pendingItem`) is done.
 */
async function renderIteratorAsync(
  this: any,
  iterator: Iterator<JSX.Element>,
  state: IteratorState,
  pendingItem: Promise<void>,
  writer: Writer,
): Promise<void> {
  try {
    await pendingItem;
    let count = 0;
    while (!state.done) {
      // Don't read more items once the stream reader is gone.
      throwIfCancelled(writer);
      const pending = renderNextItem.call(this, iterator, state, writer);
      if (isPromise(pending)) {
        await pending;
      }
      const flushed = flushIfFull(writer);
      if (flushed) {
        await flushed;
      }
      if (shouldYield(writer, ++count)) {
        await yieldToEventLoop();
      }
    }
  } catch (error) {
    stopIterator(iterator, state, error);
    throw error;
  }
}

/**
 * Reads the next item of the iterator and renders it, see renderResult().
 */
function renderNextItem(
  this: any,
  iterator: Iterator<JSX.Element>,
  state: IteratorState,
  writer: Writer,
): void | Promise<void> {
  let result: IteratorResult<JSX.Element>;
  try {
    result = iterator.next();
  } catch (error) {
    state.sourceFailed = true;
    throw error;
  }
  return renderResult.call(this, result, state, writer);
}

/**
 * Cancels the unread streams of the failed item and stops the iterator, unless the iterator
 * itself failed. Errors while stopping are ignored, so the original error wins.
 * An async iterator is stopped without waiting for it, so the render error is reported right away.
 */
function stopIterator(
  iterator: Iterator<unknown> | AsyncIterator<unknown>,
  state: IteratorState,
  error: unknown,
): void {
  // Also when the "�" of cut-off bytes before it failed (e.g. in an override), since the item
  // (e.g. a `fetch()` body) is never rendered then either.
  cancelUnreadStreams(state.item, error);
  if (!state.sourceFailed) {
    try {
      // Async iterators return a promise, whose rejection must not crash Node.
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
 * With `raw`, the items are chunks of markup from html(), see renderRawChunk().
 */
export async function renderAsyncIterable(
  this: any,
  iterable: AsyncIterable<JSX.Element>,
  writer: Writer,
  raw = false,
): Promise<void> {
  const iterator =
    typeof ReadableStream === "function" && iterable instanceof ReadableStream
      ? readStream(iterable)
      : iterable[Symbol.asyncIterator]();
  const state = createIteratorState(raw);
  const next = async () => {
    try {
      return await iterator.next();
    } catch (error) {
      state.sourceFailed = true;
      throw error;
    }
  };
  try {
    let count = 0;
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
      if (shouldYield(writer, ++count)) {
        await yieldToEventLoop();
      }
    }
  } catch (error) {
    stopIterator(iterator, state, error);
    throw error;
  }
}
