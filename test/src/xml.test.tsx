import { createElement, html, isJsxNode, jsxToStream, jsxToString } from "jsx-async-runtime";
import { strict as assert } from "node:assert";
import test from "node:test";
import { equal } from "./helpers/equal.js";
import type { Renderable } from "./helpers/renderers.js";
import { streamToChunks } from "./helpers/stream-to-chunks.js";

// Renders with both renderers, so a test can check that they agree.
async function equalXML(jsx: Renderable | (() => Renderable), str: string, context = {}) {
  const createJsx = typeof jsx === "function" ? jsx : () => jsx;
  assert.strictEqual(await jsxToString.call(context, createJsx()), str, "jsxToString");
  assert.strictEqual(
    (await streamToChunks(jsxToStream.call(context, createJsx()))).join(""),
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

test("void tags without children are self-closed, others are closed", () =>
  equalXML(
    <feed>
      <link href="/feed" rel="self" />
      <entry></entry>
      <br />
    </feed>,
    `<feed><link href="/feed" rel="self"/><entry></entry><br/></feed>`,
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

test("a this.jsxToString override and nested renders", () =>
  equalXML(
    <channel>
      <link>a</link>
      <guid>b</guid>
    </channel>,
    `<channel><link>a</link><id></id></channel>`,
    {
      jsxToString(this: unknown, jsxElement: JSX.Element) {
        if (isJsxNode(jsxElement) && jsxElement.tag === "guid") {
          return jsxToString.call(this, <id />);
        }
        return jsxToString.call(this, jsxElement);
      },
    },
  ));

test("a complete Atom feed", () =>
  equalXML(
    <>
      {html(`<?xml version="1.0" encoding="UTF-8"?>`)}
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>{"A & B <C>"}</title>
        <link href="https://example.com/feed" rel="self" />
        <link href="https://example.com/" />
        <updated>2026-12-15T00:00:00Z</updated>
        <entry>
          <title type="html">{"<b>x</b>"}</title>
          <link href="https://example.com/a" />
          <content type="html">{html("<![CDATA[<p>x</p>]]>")}</content>
          <category term="news" />
        </entry>
      </feed>
    </>,
    `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom">` +
      `<title>A &amp; B &lt;C&gt;</title><link href="https://example.com/feed" rel="self"/>` +
      `<link href="https://example.com/"/><updated>2026-12-15T00:00:00Z</updated><entry>` +
      `<title type="html">&lt;b&gt;x&lt;/b&gt;</title><link href="https://example.com/a"/>` +
      `<content type="html"><![CDATA[<p>x</p>]]></content><category term="news"></category></entry></feed>`,
  ));

test("an RSS feed and a sitemap", async () => {
  await equalXML(
    <rss version="2.0">
      <channel>
        <link>https://example.com/</link>
        <item>
          <source url="https://example.com/rss">Example</source>
          <enclosure url="https://example.com/a.mp3" length="1" type="audio/mpeg" />
        </item>
      </channel>
    </rss>,
    `<rss version="2.0"><channel><link>https://example.com/</link><item>` +
      `<source url="https://example.com/rss">Example</source>` +
      `<enclosure url="https://example.com/a.mp3" length="1" type="audio/mpeg"></enclosure></item></channel></rss>`,
  );
  await equalXML(
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url>
        <loc>{"https://example.com/?a=1&b=2"}</loc>
      </url>
    </urlset>,
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/?a=1&amp;b=2</loc></url></urlset>`,
  );
});

test("jsxXML in the context is ignored", () =>
  // The option of 3.2.0 is no longer needed, since the markup is valid in HTML and XML.
  equalXML(
    <feed>
      <entry />
      <br />
      <input hidden />
    </feed>,
    `<feed><entry></entry><br/><input hidden=""/></feed>`,
    { jsxXML: true },
  ));
