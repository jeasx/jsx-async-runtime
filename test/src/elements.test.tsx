import { createElement as classicCreateElement, html } from "jsx-async-runtime";
import { createElement } from "jsx-async-runtime/jsx-runtime";
import { strict as assert } from "node:assert";
import test from "node:test";
import Headline from "./components/Headline.js";
import { equal } from "./helpers/equal.js";

test("fragments", () =>
  equal(
    <>
      <main>
        <>
          <div>
            <Headline />
          </div>
        </>
      </main>
    </>,
    `<main><div><h1>Hello World</h1></div></main>`,
  ));

test("empty fragment", () => equal(<></>, ``));

test("void tags", () =>
  equal(
    <>
      <hr />
      <br />
      <img src="src" alt="" />
      <link href="/" />
      <input type="text" />
    </>,
    `<hr/><br/><img src="src" alt=""/><link href="/"/><input type="text"/>`,
  ));

test("void tags keep their children", () => {
  let called = false;
  const Child = () => {
    called = true;
    return "x";
  };
  return equal(
    <>
      <br>text</br>
      <img src="src">
        <Child />
      </img>
    </>,
    `<br>text</br><img src="src">x</img>`,
  ).then(() => assert.equal(called, true));
});

test("uppercase and capitalized void tags are void too", () =>
  equal(
    // Capitalized JSX names are components, so build the tags with createElement.
    <>
      {classicCreateElement("BR")}
      {classicCreateElement("IMG", { src: "src" }, "text")}
      {classicCreateElement("Br")}
      {classicCreateElement("Img", { src: "src" }, "text")}
    </>,
    `<BR/><IMG src="src">text</IMG><Br/><Img src="src">text</Img>`,
  ));

test("doctype declaration", () =>
  equal(
    <>
      {html("<!DOCTYPE html>")}
      <html lang="en">
        <head>
          <meta charset="utf-8" />
        </head>
      </html>
    </>,
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/></head></html>`,
  ));

test("valid tag names are kept", () =>
  equal(
    <>
      <my-element />
      <my-élément />
      <foreignObject />
    </>,
    `<my-element></my-element><my-élément></my-élément><foreignObject></foreignObject>`,
  ));

test("invalid tag names are skipped", () =>
  equal(
    <p>
      {["div onmouseover=alert(1)", "div>", "x/y", "1div", "<script", "a\nb", "a\u0000"].map(
        (tag) => createElement(tag, { id: "x" }, "child"),
      )}
    </p>,
    `<p></p>`,
  ));

test("content of <pre>, <textarea> and <listing> is rendered as it is", () =>
  equal(
    <>
      <pre>{"\nx"}</pre>
      <textarea>y</textarea>
      {classicCreateElement("listing", null, "z")}
    </>,
    `<pre>\nx</pre><textarea>y</textarea><listing>z</listing>`,
  ));

test("self-closed non-void tags get a closing tag", () =>
  equal(
    <>
      <div />
      <script src="a.js" />
      <textarea name="a" />
      <p></p>
    </>,
    `<div></div><script src="a.js"></script><textarea name="a"></textarea><p></p>`,
  ));

test("a complete HTML document", () =>
  equal(
    <>
      {html("<!DOCTYPE html>")}
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <link rel="stylesheet" href="/a.css" />
          <title>A &amp; B</title>
          <script src="/a.js" defer />
        </head>
        <body>
          <img src="a.png" alt="" />
          <br />
          <input type="checkbox" checked />
          <svg viewBox="0 0 10 10">
            <circle cx="5" cy="5" r="4" />
          </svg>
          <pre>{"a\nb"}</pre>
        </body>
      </html>
    </>,
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/><link rel="stylesheet" href="/a.css"/>` +
      `<title>A &amp; B</title><script src="/a.js" defer=""></script></head><body><img src="a.png" alt=""/>` +
      `<br/><input type="checkbox" checked=""/><svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"></circle></svg>` +
      `<pre>a\nb</pre></body></html>`,
  ));

// Every HTML void tag is self-closed, which is valid in HTML and XML.
const VOID_TAGS = [
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
];

test("all void tags without children are self-closed", () =>
  equal(
    <>{VOID_TAGS.map((tag) => classicCreateElement(tag, { id: "a" }))}</>,
    VOID_TAGS.map((tag) => `<${tag} id="a"/>`).join(""),
  ));

// Non-void tags that are often written self-closed in JSX. The HTML parser reads `<x/>`
// as a start tag for them, so they must get a closing tag.
const NON_VOID_TAGS = [
  "a",
  "canvas",
  "circle",
  "div",
  "i",
  "iframe",
  "noscript",
  "object",
  "path",
  "script",
  "select",
  "span",
  "style",
  "svg",
  "td",
  "template",
  "textarea",
  "title",
  "video",
];

test("non-void tags without children are closed", () =>
  equal(
    <>{NON_VOID_TAGS.map((tag) => classicCreateElement(tag, { id: "a" }))}</>,
    NON_VOID_TAGS.map((tag) => `<${tag} id="a"></${tag}>`).join(""),
  ));
