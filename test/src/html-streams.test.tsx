import { html, isJsxNode, jsxToStream, jsxToString } from "jsx-async-runtime";
import { strict as assert } from "node:assert";
import { Readable } from "node:stream";
import test from "node:test";
import { delay } from "./helpers/delay.js";
import { renderers } from "./helpers/renderers.js";
import { streamToChunks } from "./helpers/stream-to-chunks.js";

// html() also accepts a trusted stream of markup, whose chunks render without escaping.

function streamOf(...chunks: (string | Uint8Array)[]): ReadableStream<string | Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

test("string chunks of a ReadableStream render raw", async () => {
  for (const render of renderers) {
    const result = await render(<div>{html(streamOf("<b>", "a & b", "</b>"))}</div>);
    assert.strictEqual(result, "<div><b>a & b</b></div>");
  }
});

test("chunks of an async generator render raw", async () => {
  async function* chunks() {
    yield "<i>";
    await delay(1);
    yield "x";
    yield "</i>";
  }
  for (const render of renderers) {
    assert.strictEqual(await render(<p>{html(chunks())}</p>), "<p><i>x</i></p>");
  }
});

test("byte chunks are decoded, also a character split between chunks", async () => {
  const bytes = new TextEncoder().encode("<b>😀</b>");
  for (const render of renderers) {
    const result = await render(html(streamOf(bytes.slice(0, 5), bytes.slice(5))));
    assert.strictEqual(result, "<b>😀</b>");
  }
});

test("a character cut off at the end renders as the replacement character", async () => {
  const bytes = new TextEncoder().encode("😀");
  for (const render of renderers) {
    assert.strictEqual(await render(html(streamOf(bytes.slice(0, 2)))), "�");
    assert.strictEqual(await render(html(streamOf(bytes.slice(0, 2), "<br>"))), "�<br>");
  }
});

test("chunks that aren't strings or bytes render nothing", async () => {
  async function* chunks() {
    yield "a";
    yield { html: "<script>" } as any;
    yield 1 as any;
    yield "b";
  }
  for (const render of renderers) {
    assert.strictEqual(await render(html(chunks())), "ab");
  }
});

test("a stream from jsxToStream can be embedded without escaping twice", async () => {
  const Inner = async () => {
    await delay(1);
    return <p>{"<x>"}</p>;
  };
  for (const render of renderers) {
    const result = await render(<div>{html(jsxToStream(<Inner />))}</div>);
    assert.strictEqual(result, "<div><p>&lt;x&gt;</p></div>");
  }
});

test("jsxToStream sends earlier markup while waiting for a chunk", async () => {
  async function* slow() {
    await delay(10);
    yield "<b>late</b>";
  }
  const chunks = await streamToChunks(jsxToStream(<div>{html(slow())}</div>));
  assert.strictEqual(chunks[0], "<div>");
  assert.strictEqual(chunks.join(""), "<div><b>late</b></div>");
});

test("an override gets each chunk as html() markup", async () => {
  const seen: string[] = [];
  const context = {
    jsxToString(element: JSX.Element) {
      if (isJsxNode(element) && element.type === "html" && typeof element.html === "string") {
        seen.push(element.html);
      }
      return jsxToString.call(this, element);
    },
  };
  const result = await jsxToString.call(context, <div>{html(streamOf("<a>", "</a>"))}</div>);
  assert.strictEqual(result, "<div><a></a></div>");
  assert.deepStrictEqual(seen, ["<a>", "</a>"]);
});

test("an unread html() stream is cancelled when an earlier sibling throws", async () => {
  const Boom = () => {
    throw new Error("sibling");
  };
  for (const render of renderers) {
    let reason: Error | undefined;
    const stream = new ReadableStream({
      cancel(r: Error) {
        reason = r;
      },
    });
    await assert.rejects(
      async () =>
        render(
          <div>
            <Boom />
            {html(stream)}
          </div>,
        ),
      { message: "sibling" },
    );
    await delay(5);
    assert.strictEqual(reason?.message, "sibling");
  }
});

test("a stalled html() stream is cancelled when the reader cancels", async () => {
  let cancelled = false;
  const stalled = new ReadableStream<string>({
    start(controller) {
      controller.enqueue("<p>");
    },
    cancel() {
      cancelled = true;
    },
  });
  const reader = jsxToStream(<div>{html(stalled)}</div>).getReader();
  await reader.read();
  await reader.cancel();
  await delay(5);
  assert.ok(cancelled);
});

test("a failing html() stream fails the render", async () => {
  async function* failing() {
    yield "<p>";
    throw new Error("source");
  }
  for (const render of renderers) {
    await assert.rejects(async () => render(html(failing())), { message: "source" });
  }
});

test("a string still renders sync", () => {
  assert.strictEqual(jsxToString(<div>{html("<b>")}</div>), "<div><b></div>");
});

test("null and undefined render nothing, e.g. the body of a response without one", async () => {
  const response = new Response(null, { status: 204 });
  for (const render of renderers) {
    assert.strictEqual(await render(<div>{html(response.body)}</div>), "<div></div>");
    assert.strictEqual(await render(<div>{html(undefined)}</div>), "<div></div>");
  }
  assert.strictEqual(jsxToString(html(null)), "");
});

test("promise chunks are awaited and render raw", async () => {
  for (const render of renderers) {
    const stream = new ReadableStream<any>({
      start(controller) {
        controller.enqueue(Promise.resolve("<b>"));
        controller.enqueue(delay(1).then(() => new TextEncoder().encode("x")));
        controller.enqueue("</b>");
        // A promise of an element isn't markup, so it renders nothing.
        controller.enqueue(Promise.resolve(<i>no</i>));
        controller.close();
      },
    });
    assert.strictEqual(await render(<p>{html(stream)}</p>), "<p><b>x</b></p>");
  }
});

test("a Node.js readable stream of Buffers renders raw", async () => {
  for (const render of renderers) {
    const bytes = Buffer.from("<b>😀</b>");
    const stream = Readable.from([bytes.subarray(0, 5), bytes.subarray(5)]);
    assert.strictEqual(await render(<div>{html(stream)}</div>), "<div><b>😀</b></div>");
  }
});

test("an unread Node.js readable stream in html() is destroyed when rendering fails", async () => {
  const Boom = () => {
    throw new Error("sibling");
  };
  for (const render of renderers) {
    const stream = new Readable({ read() {} });
    await assert.rejects(
      async () =>
        render(
          <div>
            <Boom />
            {html(stream)}
          </div>,
        ),
      { message: "sibling" },
    );
    assert.ok(stream.destroyed);
  }
});

test("an html() stream in a void or invalid tag is cancelled", async () => {
  for (const tag of ["br", "1x"]) {
    let reason: Error | undefined;
    const stream = new ReadableStream({
      cancel(r: Error) {
        reason = r;
      },
    });
    const Tag = tag as any;
    assert.strictEqual(await jsxToString(<Tag>{html(stream)}</Tag>), tag === "br" ? "<br>" : "");
    await delay(5);
    assert.match(reason?.message ?? "", /are not rendered/);
  }
});

test("an override that returns a stream from html() unchecked gets it escaped", async () => {
  // Returning `element.html` as is hands the stream back as a plain child, which is escaped.
  // Escaping is the safe side: check `typeof element.html === "string"` to keep it raw.
  const context = {
    jsxToString(element: JSX.Element): any {
      if (isJsxNode(element) && element.type === "html") return element.html;
      return jsxToString.call(this, element);
    },
  };
  const result = await jsxToString.call(context, <div>{html(streamOf("<b>"))}</div>);
  assert.strictEqual(result, "<div>&lt;b&gt;</div>");
});
