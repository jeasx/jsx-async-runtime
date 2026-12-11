import { createElement, html, isJsxNode, jsxToStream, jsxToString } from "jsx-async-runtime";
import { strict as assert } from "node:assert";
import test from "node:test";
import { equal } from "./helpers/equal.js";
import type { Renderable } from "./helpers/renderers.js";
import { streamToChunks } from "./helpers/stream-to-chunks.js";

// Renders with both renderers in XML mode, so a test can check that they agree.
async function equalXML(jsx: Renderable | (() => Renderable), str: string, context = {}) {
  const createJsx = typeof jsx === "function" ? jsx : () => jsx;
  assert.strictEqual(
    await jsxToString.call({ ...context, jsxXML: true }, createJsx()),
    str,
    "jsxToString",
  );
  assert.strictEqual(
    (await streamToChunks(jsxToStream.call({ ...context, jsxXML: true }, createJsx()))).join(""),
    str,
    "jsxToStream",
  );
}

test("tags that are void in HTML keep their children", () =>
  equalXML(
    <channel>
      <link>https://example.com/</link>
      <source url="https://example.com/rss">Example</source>
    </channel>,
    `<channel><link>https://example.com/</link><source url="https://example.com/rss">Example</source></channel>`,
  ));

test("tags without children are self-closed", () =>
  equalXML(
    <feed>
      <link href="/feed" rel="self" />
      <entry></entry>
      <br />
    </feed>,
    `<feed><link href="/feed" rel="self"/><entry/><br/></feed>`,
  ));

test("tags with children that render nothing are closed", () =>
  equalXML(
    <entry>
      {false}
      {null}
    </entry>,
    `<entry></entry>`,
  ));

test("no newline after the start tag of <pre>, <textarea> and <listing>", () =>
  equalXML(
    <doc>
      <pre>x</pre>
      <textarea>{"\ny"}</textarea>
      {createElement("listing", null, "z")}
    </doc>,
    `<doc><pre>x</pre><textarea>\ny</textarea><listing>z</listing></doc>`,
  ));

test("true attributes get an empty value", () =>
  equalXML(
    <input disabled data-a={true} data-b={false} data-c={null} />,
    `<input disabled="" data-a=""/>`,
  ));

test("promise attributes, including true", () =>
  equalXML(
    <link href={Promise.resolve("/feed")} data-x={Promise.resolve(true)} />,
    `<link href="/feed" data-x=""/>`,
  ));

test("text and attributes are escaped like in HTML", () =>
  equalXML(
    <title lang={`"x" & 'y'`}>{"<b> & </b>"}</title>,
    `<title lang="&quot;x&quot; &amp; &#39;y&#39;">&lt;b&gt; &amp; &lt;/b&gt;</title>`,
  ));

test("raw markup is rendered as is, e.g. the XML declaration", () =>
  equalXML(
    <>
      {html(`<?xml version="1.0" encoding="UTF-8"?>`)}
      <rss version="2.0">
        <channel>{html("<![CDATA[<p>x</p>]]>")}</channel>
      </rss>
    </>,
    `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><![CDATA[<p>x</p>]]></channel></rss>`,
  ));

test("namespaced tags and attributes", () =>
  equalXML(
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="urn:image">
      <url>
        <image:image>
          <image:loc>https://example.com/a.png</image:loc>
        </image:image>
      </url>
    </urlset>,
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="urn:image"><url><image:image><image:loc>https://example.com/a.png</image:loc></image:image></url></urlset>`,
  ));

test("async children and components", () => {
  const Item = async ({ title }: { title: string }) => (
    <item>
      <title>{title}</title>
      <link>{Promise.resolve("https://example.com/a")}</link>
    </item>
  );
  return equalXML(
    () => (
      <channel>
        <Item title="A" />
        {(async function* () {
          yield <link />;
        })()}
      </channel>
    ),
    `<channel><item><title>A</title><link>https://example.com/a</link></item><link/></channel>`,
  );
});

test("a component can switch XML mode on for the tags it renders", async () => {
  function Feed(this: { jsxXML?: boolean }) {
    this.jsxXML = true;
    return (
      <channel>
        <link>https://example.com/</link>
      </channel>
    );
  }
  await equal(<Feed />, `<channel><link>https://example.com/</link></channel>`);
});

test("only true switches XML mode on", async () => {
  for (const jsxXML of ["true", 1, {}]) {
    assert.strictEqual(
      await jsxToString.call({ jsxXML }, <link>x</link>),
      `<link>`,
      String(jsxXML),
    );
  }
});

test("XML mode is off by default", () => equal(<link>x</link>, `<link>`));

test("XML mode from a polluted Object.prototype is ignored", async () => {
  (Object.prototype as any).jsxXML = true;
  try {
    await equal(
      <div>
        <br />
        <script src="a.js"></script>
      </div>,
      `<div><br><script src="a.js"></script></div>`,
    );
    // An own `jsxXML` still counts.
    await equalXML(<br />, `<br/>`);
  } finally {
    delete (Object.prototype as any).jsxXML;
  }
});

test("a this.jsxToString override and nested renders use XML mode", () =>
  equalXML(
    <channel>
      <link>a</link>
      <guid>b</guid>
    </channel>,
    `<channel><link>a</link><id/></channel>`,
    {
      jsxToString(this: unknown, jsxElement: JSX.Element) {
        if (isJsxNode(jsxElement) && jsxElement.tag === "guid") {
          return jsxToString.call(this, <id />);
        }
        return jsxToString.call(this, jsxElement);
      },
    },
  ));
