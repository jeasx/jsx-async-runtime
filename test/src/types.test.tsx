import { createElement, html, isJsxNode, jsxToString } from "jsx-async-runtime";
import { strict as assert } from "node:assert";
import test from "node:test";

// Checks the TypeScript claims of the README. The functions below are only compiled, never
// called: the test build fails when an `@ts-expect-error` line type-checks, e.g. when a type
// gets looser by mistake, or when a line without it stops type-checking.

export function htmlTakesStringsOnly() {
  html("<b>ok</b>");
  // @ts-expect-error
  html(null);
  // @ts-expect-error
  html(undefined);
  // @ts-expect-error
  html(new ReadableStream<string>());
}

export function attributesDontTakePromises() {
  // @ts-expect-error
  <img src={Promise.resolve("a.png")} />;
  // @ts-expect-error
  <div title={Promise.resolve("a")} />;
}

export function knownAttributesTakeTheirHtmlTypes() {
  const url = new URL("https://example.com/");
  <a href={String(url)} title="Home" />;
  // @ts-expect-error
  <a href={url} />;
  // @ts-expect-error
  <div title={url} />;
}

export function unknownAttributesTakeAnyValue() {
  <div data-config={{ a: 1 }} data-tags={new Set(["a"])} data-url={new URL("https://a.b/")} />;
}

export function childrenDontTakeObjectsWithoutConversion() {
  const url = new URL("https://example.com/");
  createElement("p", null, String(url));
  // @ts-expect-error
  createElement("p", null, url);

  const Card = ({ children }: { children?: JSX.Children }) => <div>{children}</div>;
  <Card>{String(url)}</Card>;
  // @ts-expect-error
  <Card>{url}</Card>;
}

export function isJsxNodeNarrows(value: unknown) {
  // @ts-expect-error
  value.tag;
  if (isJsxNode(value)) {
    const tag: JSX.ElementType | undefined = value.tag;
    return tag;
  }
}

test("isJsxNode narrows the type for an override", async () => {
  const context = {
    jsxToString(element: JSX.Element) {
      // Reads `tag` without a cast, see isJsxNodeNarrows().
      if (isJsxNode(element) && element.tag === "script") {
        return "";
      }
      return jsxToString.call(this, element);
    },
  };
  assert.strictEqual(
    await jsxToString.call(
      context,
      <p>
        <script>x</script>a
      </p>,
    ),
    "<p>a</p>",
  );
});
