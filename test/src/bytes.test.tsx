import { jsxToString } from "jsx-async-runtime";
import { strict as assert } from "node:assert";
import test from "node:test";
import { delay } from "./helpers/delay.js";
import { equal } from "./helpers/equal.js";
import { renderers, type Renderable } from "./helpers/renderers.js";

// Bytes as children aren't rendered: they would render as a list of numbers, so the render fails
// instead. Attribute values aren't checked, since bytes are rare there.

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

test("bytes as attribute value render their string form", async () => {
  await equal(<div title={bytes("ab") as any} />, `<div title="97,98"></div>`);
  await equal(<div title={Buffer.from("<ü>") as any} />, `<div title="&lt;ü&gt;"></div>`);
});

test("other typed arrays render like arrays of numbers", () =>
  equal(<p>{new Uint16Array([1, 2])}</p>, `<p>12</p>`));

test("decoded bytes render as text", async () => {
  await equal(<p>{new TextDecoder().decode(bytes("<ü>"))}</p>, `<p>&lt;ü&gt;</p>`);
  await equal(
    () => <p>{streamOf(bytes("<b>"), bytes("😀</b>")).pipeThrough(new TextDecoderStream())}</p>,
    `<p>&lt;b&gt;😀&lt;/b&gt;</p>`,
  );
});

test("an override gets bytes as they are", async () => {
  // Only the default rendering fails for bytes, so an override can decode them itself.
  const context = {
    jsxToString(element: JSX.Element): string | Promise<string> {
      if (element instanceof Uint8Array) {
        return new TextDecoder().decode(element);
      }
      return jsxToString.call(this, element);
    },
  };
  assert.strictEqual(
    await jsxToString.call(context, <p>{bytes("<b>ü</b>")}</p>),
    "<p><b>ü</b></p>",
  );
});
