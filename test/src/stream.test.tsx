import { createElement, isJsxNode, jsxToStream, jsxToString } from "jsx-async-runtime";
import { strict as assert } from "node:assert";
import test from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import Timeout from "./components/Timeout.js";
import { delay } from "./helpers/delay.js";
import { rejectAfter } from "./helpers/reject-after.js";
import { streamToChunks } from "./helpers/stream-to-chunks.js";

test("stream sends sync markup as one chunk", async () =>
  assert.deepStrictEqual(
    await streamToChunks(
      jsxToStream(
        <p>
          <b>a</b>
          {"b"}
        </p>,
      ),
    ),
    [`<p><b>a</b>b</p>`],
  ));

test("stream of empty element closes without chunks", async () =>
  assert.deepStrictEqual(await streamToChunks(jsxToStream(<></>)), []));

test("stream flushes before waiting for async components", async () =>
  assert.deepStrictEqual(
    await streamToChunks(
      jsxToStream.call(
        {},
        <main>
          <h1>Title</h1>
          <Timeout>a</Timeout>
          <hr />
          {Promise.resolve("b")}
          <footer />
        </main>,
      ),
    ),
    [`<main><h1>Title</h1>`, `<div>a</div><hr/>`, `b<footer></footer></main>`],
  ));

test("stream sends async iterable items as they arrive", async () => {
  async function* items() {
    yield <li>1</li>;
    await delay(5);
    yield <li>2</li>;
  }
  const chunks = await streamToChunks(jsxToStream(<ul>{items()}</ul>));
  // Like promise children, the markup so far is sent while waiting for each item.
  assert.deepStrictEqual(chunks, [`<ul>`, `<li>1</li>`, `<li>2</li>`, `</ul>`]);
});

test("stream errors on sync component error", () => {
  const Broken = () => {
    throw new Error("boom");
  };
  return assert.rejects(streamToChunks(jsxToStream.call({}, <Broken />)), /boom/);
});

test("stream errors after sending markup rendered before an async error", async () => {
  const Broken = async () => {
    throw new Error("boom async");
  };
  const reader = jsxToStream
    .call(
      {},
      <p>
        a<Broken />
      </p>,
    )
    .getReader();
  assert.deepStrictEqual(await reader.read(), { done: false, value: "<p>a" });
  await assert.rejects(reader.read(), /boom async/);
});

test("stream cancelled while waiting doesn't crash and stops rendering", async () => {
  let calls = 0;
  const Slow = async () => {
    calls++;
    await delay(10);
    return "x";
  };
  const reader = jsxToStream
    .call(
      {},
      <p>
        a<Slow />b<Slow />c
      </p>,
    )
    .getReader();
  assert.deepStrictEqual(await reader.read(), { done: false, value: "<p>a" });
  await reader.cancel();
  await delay(50);
  assert.strictEqual(calls, 1);
});

test("stream cancelled before the last async component finishes doesn't crash", async () => {
  const reader = jsxToStream
    .call(
      {},
      <p>
        a<Timeout ms={10}>x</Timeout>b
      </p>,
    )
    .getReader();
  await reader.read();
  await reader.cancel();
  await delay(50);
});

test("stream cancelled while a promise child is pending stops before the next promise child", async () => {
  // A thenable records whether rendering ever waits for it.
  // No text between the promise children, so nothing is left to send when the
  // next one is reached: only the cancel check in flush() can stop the render there.
  let awaited = false;
  const next = {
    then(resolve: (value: string) => void) {
      awaited = true;
      resolve("y");
    },
  };
  const reader = jsxToStream
    .call(
      {},
      <p>
        a{delay(10, null)}
        {next}c
      </p>,
    )
    .getReader();
  assert.deepStrictEqual(await reader.read(), { done: false, value: "<p>a" });
  await reader.cancel();
  await delay(50);
  assert.strictEqual(awaited, false);
});

test("stream cancel stops an async iterable", async () => {
  let pulled = 0;
  let stopped = false;
  async function* items() {
    try {
      for (;;) {
        pulled++;
        yield "x".repeat(1000);
        await delay(5);
      }
    } finally {
      stopped = true;
    }
  }
  const stream = jsxToStream(<div>{items()}</div>);
  const reader = stream.getReader();
  await reader.read();
  await reader.cancel();
  const afterCancel = pulled;
  await delay(30);
  assert.ok(stopped, "source was not stopped");
  assert.ok(pulled <= afterCancel + 1, `pulled ${pulled - afterCancel} items after cancel`);
});

test("a failing item cancels the rest of a ReadableStream child", async () => {
  let cancelled = false;
  const Fail = () => {
    throw new Error("fail");
  };
  const body = new ReadableStream<JSX.Element>({
    start(controller) {
      controller.enqueue(<Fail />);
      controller.enqueue("never rendered");
    },
    cancel() {
      cancelled = true;
    },
  });
  await assert.rejects(async () => jsxToString(<div>{body}</div>), /fail/);
  await delay(10);
  assert.ok(cancelled, "source was not cancelled");
});

test("an async iterable reached after the stream was cancelled leaves no unhandled rejection", async () => {
  async function* items() {
    yield "a";
  }
  let unhandled: unknown;
  const onUnhandled = (error: unknown) => (unhandled = error);
  process.on("unhandledRejection", onUnhandled);
  try {
    // The promise child resolves after the cancel, so the iterable is rendered
    // with the stream already cancelled and never asked for an item.
    const reader = jsxToStream(<div>{delay(10).then(() => items())}</div>).getReader();
    await reader.read();
    await reader.cancel();
    await delay(30);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
  assert.equal(unhandled, undefined);
});

test("a ReadableStream reached after the stream was cancelled is cancelled", async () => {
  let cancelled = false;
  // Like a proxy component whose fetch() is still loading when the client disconnects.
  async function Proxy() {
    await delay(10);
    return new ReadableStream<string>({
      pull(controller) {
        controller.enqueue("x");
      },
      cancel() {
        cancelled = true;
      },
    });
  }
  const reader = jsxToStream(
    <div>
      <Proxy />
    </div>,
  ).getReader();
  await reader.read();
  await reader.cancel();
  await delay(30);
  assert.ok(cancelled, "source was not cancelled");
});

test("a ReadableStream yielded after the stream was cancelled is cancelled", async () => {
  let cancelled = false;
  async function* Pages() {
    await delay(5);
    yield new ReadableStream<string>({
      cancel() {
        cancelled = true;
      },
    });
  }
  // Rendering starts right away, so it already waits for the first item at the cancel.
  await jsxToStream(<Pages />).cancel();
  await delay(20);
  assert.ok(cancelled, "source was not cancelled");
});

test("a ReadableStream reached after a cancel is cancelled without calling the override", async () => {
  let cancelled = false;
  let calls = 0;
  const context = {
    jsxToString(element: JSX.Element) {
      calls++;
      return jsxToString.call(this, element);
    },
  };
  async function Proxy() {
    await delay(5);
    return new ReadableStream<string>({
      cancel() {
        cancelled = true;
      },
    });
  }
  await jsxToStream.call(context, <Proxy />).cancel();
  await delay(20);
  assert.ok(cancelled, "source was not cancelled");
  assert.strictEqual(calls, 0);
});

test("promises that arrive after the stream was cancelled leave no unhandled rejection", async () => {
  // Loads that fail after the client disconnected, e.g. since their queries were aborted.
  async function* Pages() {
    await delay(5);
    yield [rejectAfter(5, "yielded after the cancel")];
  }
  async function List() {
    await delay(5);
    return [rejectAfter(5, "returned after the cancel")];
  }
  const context = {
    jsxToString(element: JSX.Element) {
      return jsxToString.call(this, element);
    },
  };
  await jsxToStream(<Pages />).cancel();
  await jsxToStream.call(context, <List />).cancel();
  // An unhandled rejection would fail this test.
  await delay(30);
});

test("stream cancel doesn't leave an override promise unhandled", async () => {
  const Slow = () => delay(20, "slow");
  const context = {
    jsxToString(element: JSX.Element) {
      if (element === "after") {
        return Promise.reject(new Error("override failed"));
      }
      return jsxToString.call({}, element);
    },
  };
  const stream = jsxToStream.call(
    context,
    <div>
      <Slow />
      after
    </div>,
  );
  const reader = stream.getReader();
  await reader.read();
  await reader.cancel();
  // An unhandled rejection would fail this test.
  await delay(50);
});

test("stream cancel stops calling a jsxToString override", async () => {
  let calls = 0;
  async function Item({ i }: { i: number }) {
    calls++;
    await delay(5);
    return <li>{i}</li>;
  }
  // Like the README example: every element is rendered by a nested jsxToString call.
  const context = {
    jsxToString(element: JSX.Element) {
      return jsxToString.call(this, element);
    },
  };
  // The root tag isn't rendered by the override, so `<div>` is sent while the items render.
  // Each item is a child of its own, so the stream passes each one to the override.
  // A nested render isn't stopped by the cancel, so it may finish, but no new one starts.
  const items = Array.from({ length: 20 }, (_, i) => <Item i={i} />);
  const reader = jsxToStream.call(context, createElement("div", null, ...items)).getReader();
  assert.deepStrictEqual(await reader.read(), { done: false, value: "<div>" });
  await delay(12);
  const atCancel = calls;
  await reader.cancel();
  await delay(60);
  assert.strictEqual(calls, atCancel, `${calls - atCancel} components called after cancel`);
});

test("stream of a long async iterable doesn't grow memory per item", async () => {
  // Measured with gc between samples. A leak of a cancel listener per item
  // grew the heap by about 250 bytes per item, so 200k items added about 50 MB.
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc") as () => void;
  const heap: number[] = [];
  async function* items() {
    for (let i = 0; i <= 200_000; i++) {
      if (i % 100_000 === 0) {
        gc();
        heap.push(process.memoryUsage().heapUsed);
      }
      await null;
      yield "";
    }
  }
  await streamToChunks(jsxToStream(<p>{items()}</p>));
  const growth = heap.at(-1)! - heap[0]!;
  assert.ok(growth < 10_000_000, `heap grew by ${(growth / 1e6).toFixed(1)} MB`);
});

test("stream reports a bad context through the stream instead of throwing", async () => {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  const stream = jsxToStream.call(proxy, <p>a</p>);
  await assert.rejects(stream.getReader().read(), TypeError);
});

test("a jsxToString call inside an override runs to the end after a cancel", async () => {
  const calls: string[] = [];
  async function Step({ name }: { name: string }) {
    await delay(10);
    calls.push(name);
    return name;
  }
  // Renders a section with a nested call, e.g. to change its markup.
  // The nested render has its own writer, so the stream's cancel doesn't reach it.
  const context = {
    jsxToString(element: JSX.Element) {
      if (isJsxNode(element) && element.tag === "section") {
        return jsxToString.call({}, element);
      }
      return jsxToString.call(this, element);
    },
  };
  const reader = jsxToStream
    .call(
      context,
      <div>
        <section>
          <Step name="a" />
          <Step name="b" />
        </section>
        <Step name="after" />
      </div>,
    )
    .getReader();
  assert.deepStrictEqual(await reader.read(), { done: false, value: "<div>" });
  await reader.cancel();
  await delay(60);
  assert.deepStrictEqual(calls, ["a", "b"]);
});
