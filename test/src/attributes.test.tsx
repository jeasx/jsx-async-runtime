import { createElement as classicCreateElement, html } from "jsx-async-runtime";
import { strict as assert } from "node:assert";
import test from "node:test";
import { delay } from "./helpers/delay.js";
import { equal } from "./helpers/equal.js";
import { rejects } from "./helpers/rejects.js";

test("boolean attributes", () =>
  equal(
    <div
      hidden
      autocapitalize="off"
      contenteditable={true}
      itemscope={false}
      defer=""
      autofocus="autofocus"
    />,
    `<div hidden="" autocapitalize="off" contenteditable="" defer="" autofocus="autofocus"></div>`,
  ));

test("null or undefined attributes", () =>
  equal(<div id={null} title={undefined} />, `<div></div>`));

test("empty string attribute", () => equal(<div title="" />, `<div title=""></div>`));

test("numeric attributes", () =>
  equal(<div tabindex={0} data-n={-1} />, `<div tabindex="0" data-n="-1"></div>`));

test("elements and html() as attribute values render nothing", () =>
  equal(
    // Built with createElement, since the types don't allow these values.
    classicCreateElement("div", {
      title: <b>x</b>,
      "data-raw": html("<b>"),
      style: html("color: red"),
      class: <i />,
      "data-config": { a: 1, el: <b />, list: [<b />, 2] },
    }),
    `<div data-config="{&quot;a&quot;:1,&quot;list&quot;:[null,2]}"></div>`,
  ));

test("bigint attribute", () => equal(<div data-n={10n} />, `<div data-n="10"></div>`));

test("URL attribute uses its string form", () => {
  const url: any = new URL("https://x.dev/a?b=1&c=2");
  return equal(<a href={url} />, `<a href="https://x.dev/a?b=1&amp;c=2"></a>`);
});

test("Date attribute uses its string form", () => {
  const date: any = new Date(0);
  return equal(<time datetime={date} />, `<time datetime="${String(date)}"></time>`);
});

test("json array attribute", () =>
  equal(<div data-x={[1, "a"]} />, `<div data-x="[1,&quot;a&quot;]"></div>`));

test("null-prototype object attribute is JSON-encoded", () => {
  const value = Object.assign(Object.create(null), { a: 1 });
  return equal(<div data-x={value} />, `<div data-x="{&quot;a&quot;:1}"></div>`);
});

test("bigint in json attribute is encoded as string", () =>
  equal(
    <div data-x={{ id: 9007199254740993n, list: [1n] }} />,
    `<div data-x="{&quot;id&quot;:&quot;9007199254740993&quot;,&quot;list&quot;:[&quot;1&quot;]}"></div>`,
  ));

test("json attribute without a JSON form renders nothing", () =>
  equal(
    <div data-x={{ toJSON: () => undefined }} data-y={{ toJSON: () => "ok" }} />,
    `<div data-y="&quot;ok&quot;"></div>`,
  ));

test("escape attribute", () =>
  equal(
    <div data-props={`"><script>alert("help");</script>&amp;`}></div>,
    `<div data-props="&quot;&gt;&lt;script&gt;alert(&quot;help&quot;);&lt;/script&gt;&amp;amp;"></div>`,
  ));

test("escape single quote in attribute", () =>
  equal(<div title="it's" />, `<div title="it&#39;s"></div>`));

test("escape json attribute", () =>
  equal(
    <h1 data-props={{ hello: "world" }}>Hello</h1>,
    `<h1 data-props="{&quot;hello&quot;:&quot;world&quot;}">Hello</h1>`,
  ));

test("function and symbol attributes are skipped", () => {
  const props: any = { onclick: () => alert(1), "data-s": Symbol("s") };
  return equal(<button {...props} type="button" />, `<button type="button"></button>`);
});

test("invalid attribute names are skipped", () => {
  const props: any = {
    "x onclick": "1",
    'a b="c" onload': "1",
    "x/onclick": "1",
    "x\nonclick": "1",
    "x\tonclick": "1",
    'x"><script>': "1",
    "x'": "1",
    "x<": "1",
    "x&": "1",
    "x=": "1",
    "x\u0000": "1",
    "": "1",
    id: "ok",
  };
  return equal(<img {...props} />, `<img id="ok"/>`);
});

test("framework attribute names are kept", () => {
  const props: any = { "@click": "f()", "x-on:click": "g()", ":class": "c", "hx-get": "/" };
  return equal(
    <div {...props} />,
    `<div @click="f()" x-on:click="g()" :class="c" hx-get="/"></div>`,
  );
});

test("custom element with aria and data attributes", () =>
  equal(
    <my-element aria-label="x" data-id="1"></my-element>,
    `<my-element aria-label="x" data-id="1"></my-element>`,
  ));

test("own __proto__ attribute is rendered", () => {
  // Spreading parsed JSON gives an own `__proto__` key.
  const props = JSON.parse(`{"__proto__":"x","id":"a"}`);
  return equal(<div {...props} />, `<div __proto__="x" id="a"></div>`);
});

const PROMISE_ERROR =
  "A promise can't be rendered as an attribute value. Await it in the component first, " +
  "e.g. `const src = await loadSrc();` and then `<img src={src} />`.";

// Built with createElement, since the attribute types don't allow promises.
test("promise attribute rejects", () =>
  rejects(() => classicCreateElement("img", { src: Promise.resolve("a.png") }), PROMISE_ERROR));

test("thenable attribute rejects without calling then()", async () => {
  let thenCalled = false;
  const thenable = {
    then() {
      thenCalled = true;
    },
  };
  await rejects(() => classicCreateElement("img", { src: thenable }), PROMISE_ERROR);
  assert.strictEqual(thenCalled, false);
});

test("several promise attributes reject, also when they reject themselves", () =>
  rejects(
    () =>
      classicCreateElement("img", {
        alt: "",
        src: Promise.resolve("a.png"),
        title: Promise.reject(new Error("title")),
        width: delay(5).then(() => Promise.reject(new Error("width"))),
      }),
    PROMISE_ERROR,
  ));

test("promise nested in an array attribute rejects", () =>
  rejects(() => <div data-x={[1, Promise.resolve(2)]} />, PROMISE_ERROR));

test("promise nested in an object attribute rejects", () =>
  rejects(() => <div data-x={{ a: { b: Promise.resolve(1) } }} />, PROMISE_ERROR));

test("rejected promise nested in an attribute rejects instead of being lost", () =>
  rejects(() => <div data-x={[Promise.reject(new Error("nested"))]} />, PROMISE_ERROR));

// jsx() only guards promises one level deep in a plain object. Deeper ones are marked as handled
// when the render fails on them, so they can't crash Node (rejects() waits for that).
test("rejected promise nested deeper in an attribute doesn't crash", () =>
  rejects(() => <div data-x={[{ p: Promise.reject(new Error("deep")) }]} />, PROMISE_ERROR));

test("props that aren't rendered as attributes are not awaited", async () => {
  const never = Promise.reject(new Error("never awaited"));
  let thenCalled = false;
  const thenableFunction = Object.assign(() => {}, {
    then() {
      thenCalled = true;
    },
  });
  await equal(
    // Built with createElement, since the types don't allow these props.
    classicCreateElement("div", {
      key: never,
      "bad name": never,
      onclick: thenableFunction,
      title: "t",
    }),
    `<div title="t"></div>`,
  );
  assert.strictEqual(thenCalled, false);
});

test("Map, Set and class instances without toString render nothing", () => {
  class Point {
    x = 1;
  }
  return equal(
    <div
      data-a={new Map([[1, 2]])}
      data-b={new Set([1])}
      data-c={new Point()}
      data-d={Object.create(Object.create(null))}
      id="x"
    />,
    `<div id="x"></div>`,
  );
});
