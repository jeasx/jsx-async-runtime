import { html, jsxToString } from "jsx-async-runtime";
import { strict as assert } from "node:assert";
import { Readable } from "node:stream";
import test from "node:test";
import { delay } from "./helpers/delay.js";
import { equal } from "./helpers/equal.js";
import { renderers, type Renderable } from "./helpers/renderers.js";

// Bytes aren't rendered: they would render as a list of numbers, so the render fails instead.

const bytes = (text: string) => new TextEncoder().encode(text);

async function rejectsWithBytesError(createJsx: () => Renderable) {
  for (const render of renderers) {
    await assert.rejects(
      async () => render(createJsx()),
      (error: unknown) =>
        error instanceof TypeError && /Bytes .* can't be rendered/.test(error.message),
    );
  }
}

function streamOf(...chunks: unknown[]): ReadableStream<any> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

test("bytes as child fail the render", () => rejectsWithBytesError(() => <p>{bytes("a")}</p>));

test("Buffer as child fails the render", () =>
  rejectsWithBytesError(() => <p>{Buffer.from("a")}</p>));

test("bytes as top-level element fail the render", () =>
  rejectsWithBytesError(() => bytes("a") as any));

test("bytes fail the render synchronously as a rejected promise", async () => {
  const result = jsxToString(<p>{bytes("a")}</p>);
  assert.ok(result instanceof Promise);
  await assert.rejects(result, TypeError);
});

test("component returning bytes fails the render", () => {
  const Bytes = () => bytes("a") as any;
  return rejectsWithBytesError(() => <Bytes />);
});

test("promise of bytes fails the render", () =>
  rejectsWithBytesError(() => <p>{delay(1).then(() => bytes("a"))}</p>));

test("bytes in an array, a generator and an async iterable fail the render", async () => {
  await rejectsWithBytesError(() => <p>{["a", bytes("b")]}</p>);
  function* sync() {
    yield "a";
    yield bytes("b");
  }
  await rejectsWithBytesError(() => <p>{sync()}</p>);
  await rejectsWithBytesError(() => <p>{streamOf("a", bytes("b"))}</p>);
});

test("bytes as attribute value fail the render", () =>
  rejectsWithBytesError(() => <div title={bytes("a") as any} />));

test("byte chunks of an html() stream fail the render", async () => {
  await rejectsWithBytesError(() => html(streamOf("<b>", bytes("x"), "</b>")));
  await rejectsWithBytesError(() => html(Readable.from([Buffer.from("<b>")])));
});

test("other typed arrays render like arrays of numbers", () =>
  equal(<p>{new Uint16Array([1, 2])}</p>, `<p>12</p>`));

test("decoded bytes render as text", async () => {
  await equal(<p>{new TextDecoder().decode(bytes("<ü>"))}</p>, `<p>&lt;ü&gt;</p>`);
  await equal(
    () => html(streamOf(bytes("<b>"), bytes("😀</b>")).pipeThrough(new TextDecoderStream())),
    `<b>😀</b>`,
  );
});
