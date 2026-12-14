import { html, jsxToString } from "jsx-async-runtime";
import { strict as assert } from "node:assert";
import test from "node:test";
import vm from "node:vm";
import { equal } from "./helpers/equal.js";

/**
 * Creates bytes in another realm, like a `node:vm` context or a test runner's sandbox does,
 * so `instanceof Uint8Array` is false for them. Takes text (encoded as UTF-8) or byte values.
 */
function foreignBytes(content: string | number[]): Uint8Array {
  const values = typeof content === "string" ? [...new TextEncoder().encode(content)] : content;
  const bytes = vm.runInNewContext("new Uint8Array(values)", { values }) as Uint8Array;
  assert.ok(!(bytes instanceof Uint8Array), "the bytes are from this realm");
  return bytes;
}

test("bytes render as escaped UTF-8 text", () =>
  equal(<pre>{Buffer.from("a < b ü")}</pre>, `<pre>\na &lt; b ü</pre>`));

test("Uint8Array renders as UTF-8 text", () =>
  equal(<pre>{new TextEncoder().encode("€ & co")}</pre>, `<pre>\n€ &amp; co</pre>`));

test("bytes as top-level element", () => equal(Buffer.from("ü"), `ü`));

test("component returning bytes", () => {
  const File = () => Buffer.from("<x>");
  return equal(
    <pre>
      <File />
    </pre>,
    `<pre>\n&lt;x&gt;</pre>`,
  );
});

test("other typed arrays render like arrays of numbers", () =>
  equal(<p>{new Uint16Array([1, 2])}</p>, `<p>12</p>`));

test("byte stream renders as escaped UTF-8 text", () =>
  // A `fetch()` body is a stream of bytes, like this one.
  equal(() => <pre>{new Response("héllo <b>").body}</pre>, `<pre>\nhéllo &lt;b&gt;</pre>`));

test("character split between byte chunks", () => {
  // "ü" is 0xc3 0xbc in UTF-8.
  const createStream = () =>
    new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([0x61, 0xc3]));
        controller.enqueue(new Uint8Array([0xbc, 0x62]));
        controller.close();
      },
    });
  return equal(() => <p>{createStream()}</p>, `<p>aüb</p>`);
});

test("character split between byte children", () =>
  // "ü" is 0xc3 0xbc in UTF-8, e.g. chunks collected from a stream.
  equal(<p>{[new Uint8Array([0x61, 0xc3]), new Uint8Array([0xbc, 0x62])]}</p>, `<p>aüb</p>`));

test("character split between byte chunks of a generator", () => {
  function* chunks() {
    yield Buffer.from([0xe2, 0x82]);
    yield Buffer.from([0xac]);
    yield Buffer.from(" & co");
  }
  return equal(() => <p>{chunks()}</p>, `<p>€ &amp; co</p>`);
});

test("character split between byte children after an async sibling", () =>
  equal(
    <p>
      {Promise.resolve("x")}
      {new Uint8Array([0xc3])}
      {new Uint8Array([0xbc])}
    </p>,
    `<p>xü</p>`,
  ));

test("character cut off before a child that isn't bytes", () =>
  equal(
    <p>
      {new Uint8Array([0xc3])}
      {new Uint8Array([0xbc, 0xc3])}
      {"y"}
      {new Uint8Array([0xbc])}
    </p>,
    `<p>ü�y�</p>`,
  ));

test("character cut off at the end of the bytes", () => {
  async function* bytes() {
    yield new Uint8Array([0x61, 0xc3]);
  }
  return equal(() => <p>{bytes()}</p>, `<p>a\uFFFD</p>`);
});

test("bytes mixed with other async iterable items", () => {
  async function* items() {
    yield new Uint8Array([0xc3]);
    yield new Uint8Array([0xbc]);
    yield <b>x</b>;
    // Cut off by the next item.
    yield new Uint8Array([0xc3]);
    yield "y";
  }
  return equal(() => <p>{items()}</p>, `<p>ü<b>x</b>\uFFFDy</p>`);
});

test("character split between bytes and a promise of bytes", () =>
  equal(
    <p>
      {new Uint8Array([0x61, 0xc3])}
      {Promise.resolve(new Uint8Array([0xbc, 0x62]))}
    </p>,
    `<p>aüb</p>`,
  ));

test("character split between a promise of bytes and bytes", () =>
  equal(
    <p>
      {Promise.resolve(new Uint8Array([0xc3]))}
      {new Uint8Array([0xbc])}
    </p>,
    `<p>ü</p>`,
  ));

test("character split between promises of bytes", () =>
  equal(
    <p>
      {Promise.resolve(new Uint8Array([0xe2]))}
      {Promise.resolve(new Uint8Array([0x82]))}
      {new Uint8Array([0xac])}
    </p>,
    `<p>€</p>`,
  ));

test("character cut off before a promise that isn't bytes", () =>
  equal(
    <p>
      {new Uint8Array([0x61, 0xc3])}
      {Promise.resolve(<b>x</b>)}
      {Promise.resolve(new Uint8Array([0xbc]))}
    </p>,
    `<p>a�<b>x</b>�</p>`,
  ));

test("character split between bytes and a promise of bytes in a generator", () => {
  function* items() {
    yield new Uint8Array([0xc3]);
    yield Promise.resolve(new Uint8Array([0xbc]));
    // Cut off by a promise that isn't bytes.
    yield new Uint8Array([0xc3]);
    yield Promise.resolve("y");
  }
  return equal(() => <p>{items()}</p>, `<p>ü�y</p>`);
});

test("character split between a promise of bytes and bytes in a generator and an async iterable", () => {
  // "ü" is 0xc3 0xbc in UTF-8.
  const items = () => [Promise.resolve(new Uint8Array([0xc3])), new Uint8Array([0xbc])];
  function* generator() {
    yield* items();
  }
  // A source that yields promises as is, unlike an async generator, which awaits them.
  const asyncIterable = (): AsyncIterable<JSX.Element> => ({
    [Symbol.asyncIterator]: () => {
      const queue = items();
      return { next: async () => ({ done: !queue.length, value: queue.shift() }) };
    },
  });
  return equal(
    () => (
      <p>
        {generator()}
        {asyncIterable()}
      </p>
    ),
    `<p>üü</p>`,
  );
});

test("override gets bytes split before a promise as text", async () => {
  const seen: unknown[] = [];
  const context = {
    jsxToString(element: JSX.Element) {
      seen.push(element);
      return jsxToString.call(this, element);
    },
  };
  const html = await jsxToString.call(
    context,
    <p>
      {new Uint8Array([0xc3])}
      {Promise.resolve(new Uint8Array([0xbc]))}
    </p>,
  );
  assert.strictEqual(html, `<p>ü</p>`);
  assert.ok(
    seen.every((item) => !(item instanceof Uint8Array)),
    "the override got bytes",
  );
});

test("bytes from another realm render as escaped UTF-8 text", () =>
  equal(<pre>{foreignBytes("a < b ü")}</pre>, `<pre>\na &lt; b ü</pre>`));

test("bytes from another realm as top-level element", () => equal(foreignBytes("ü"), `ü`));

test("bytes from another realm as attribute value", () =>
  equal(<p data-text={foreignBytes("a & ü")} />, `<p data-text="a &amp; ü"></p>`));

test("character split between byte children from another realm", () =>
  // "ü" is 0xc3 0xbc in UTF-8.
  equal(<p>{[foreignBytes([0x61, 0xc3]), foreignBytes([0xbc, 0x62])]}</p>, `<p>aüb</p>`));

test("html() stream of bytes from another realm renders raw", () => {
  async function* chunks() {
    // "😀" is 0xf0 0x9f 0x98 0x80 in UTF-8, split between two chunks.
    yield foreignBytes([0x3c, 0x62, 0x3e, 0xf0, 0x9f]);
    yield foreignBytes([0x98, 0x80, 0x3c, 0x2f, 0x62, 0x3e]);
  }
  return equal(() => <p>{html(chunks())}</p>, `<p><b>😀</b></p>`);
});

test("override gets bytes from another realm as text", async () => {
  const seen: unknown[] = [];
  const context = {
    jsxToString(element: JSX.Element) {
      seen.push(element);
      return jsxToString.call(this, element);
    },
  };
  const File = () => foreignBytes("<x>");
  const markup = await jsxToString.call(context, <File />);
  assert.strictEqual(markup, `&lt;x&gt;`);
  assert.ok(seen.includes("<x>"), "the override didn't get the bytes as text");
});

test("other typed arrays from another realm render like arrays of numbers", () => {
  const numbers = vm.runInNewContext("new Uint16Array([1, 2])") as Uint16Array;
  return equal(<p>{numbers}</p>, `<p>12</p>`);
});

test("objects that only claim to be bytes aren't bytes", () => {
  // Not a real typed array, so it renders like any iterable, not as text.
  const fake = { [Symbol.toStringTag]: "Uint8Array", *[Symbol.iterator]() { yield 104; yield 105; } };
  return equal(() => <p>{fake}</p>, `<p>104105</p>`);
});
