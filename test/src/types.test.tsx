import {
  createElement,
  Fragment,
  html,
  isJsxNode,
  jsxToStream,
  jsxToString,
} from "jsx-async-runtime";
import { strict as assert } from "node:assert";
import test from "node:test";

declare global {
  namespace JSX {
    // A project's own element, see ownElementsAreTypeChecked().
    interface IntrinsicElementAttributes {
      "x-badge": { size?: "s" | "m" } & HTMLAttributes;
    }
  }
}

// Checks the TypeScript claims of the README. The functions below are only compiled, never
// called: the test build fails when an `@ts-expect-error` line type-checks, e.g. when a type
// gets looser by mistake, or when a line without it stops type-checking.

export function htmlTakesStringsOnly() {
  html("<b>ok</b>");
  // @ts-expect-error: null isn't a string
  html(null);
  // @ts-expect-error: undefined isn't a string
  html(undefined);
  // @ts-expect-error: a stream isn't a string
  html(new ReadableStream<string>());
}

export function attributesDontTakePromises() {
  // @ts-expect-error: promises aren't awaited in attributes
  <img src={Promise.resolve("a.png")} />;
  // @ts-expect-error: promises aren't awaited in attributes
  <div title={Promise.resolve("a")} />;
}

export function knownAttributesTakeTheirHtmlTypes() {
  const url = new URL("https://example.com/");
  <a href={String(url)} title="Home" />;
  // @ts-expect-error: a URL isn't a string
  <a href={url} />;
  // @ts-expect-error: a URL isn't a string
  <div title={url} />;
}

export function crossoriginNeedsNoValue() {
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />;
  <script src="a.js" crossorigin />;
  <img src="a.png" crossorigin />;
  <audio src="a.mp3" crossorigin />;
  <video src="a.mp4" crossorigin />;
  // `false` leaves the attribute out, so a condition works.
  const isRemote = Boolean(process.env.REMOTE);
  <img src="a.png" crossorigin={isRemote} />;
  <link rel="preload" href="a.woff2" crossorigin={isRemote && "anonymous"} />;
  // @ts-expect-error: not a valid value
  <img src="a.png" crossorigin="yes" />;
}

export function attributesWithAnEmptyDefaultNeedNoValue() {
  <iframe src="a.html" sandbox />;
  <img src="a.png" alt />;
  <video src="a.mp4" preload />;
  <audio src="a.mp3" preload />;
  // `false` leaves the attribute out, so a condition works.
  const isUntrusted = Boolean(process.env.UNTRUSTED);
  <iframe src="a.html" sandbox={isUntrusted} />;
  // @ts-expect-error: leaves `alt` out, so screen readers may read the file name
  <img src="a.png" alt={false} />;
  // @ts-expect-error: leaves `preload` out instead of turning it off, which `"none"` does
  <video src="a.mp4" preload={false} />;
}

export function attributesTakeUndefined(text: string | undefined, isOn: boolean | undefined) {
  // Only checked with `exactOptionalPropertyTypes`, see tsconfig.json.
  const Item = () => <li />;
  <div id={text} aria-label={text} hidden={isOn} />;
  <svg width={text} />;
  <Item key={text} />;
}

export function fragmentsTakeChildrenAndKey() {
  <Fragment key="a">
    <b />
    text
  </Fragment>;
  <Fragment />;
  // @ts-expect-error: a fragment has no attributes
  <Fragment class="a" />;
}

export function blockingTakesRenderOnly() {
  <link rel="stylesheet" href="a.css" blocking="render" />;
  <script src="a.js" blocking="render" />;
  <style blocking="render" />;
  // @ts-expect-error: not a valid value
  <link rel="stylesheet" href="a.css" blocking="style" />;
  // @ts-expect-error: not a valid value
  <script src="a.js" blocking="script" />;
  // @ts-expect-error: not a valid value
  <style blocking="style" />;
}

export function deprecatedAlignmentTakesItsHtmlValues() {
  <br clear="all" />;
  <caption align="top" />;
  <caption align="bottom" />;
  <img src="a.png" align="middle" />;
  <iframe src="a.html" align="top" />;
  <iframe src="a.html" align="middle" />;
  <iframe src="a.html" align="bottom" />;
  <td align="char" char="." />;
}

export function formMethodsTakeUppercase() {
  <form method="POST" />;
  <form method="GET" />;
  <button formmethod="POST" />;
  <input type="submit" formmethod="POST" />;
  // @ts-expect-error: not a valid value, forms only support GET and POST
  <form method="PUT" />;
}

export function metaContentTakesNumbers() {
  <meta property="og:image:width" content={1200} />;
}

export function paramValueTakesNumbers() {
  <param name="width" value={1200} />;
}

export function newerAttributesTakeTheirHtmlValues() {
  <button commandfor="menu" command="show-modal" />;
  <button commandfor="menu" command="--spin" />;
  <dialog closedby="any" />;
  <main headingoffset={1} headingreset />;
  <p contenteditable autocorrect="off" />;
  <input autocorrect="off" />;
  <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#000" />;
  <template shadowrootmode="open" shadowrootcustomelementregistry />;
  // @ts-expect-error: custom commands start with `--`
  <button commandfor="menu" command="spin" />;
  // @ts-expect-error: not a valid value
  <dialog closedby="click" />;
  // @ts-expect-error: leaves `autocorrect` out instead of turning it off, which `"off"` does
  <input autocorrect={false} />;
}

export function ownElementsAreTypeChecked(text: string | undefined) {
  <x-badge size="s" class={text} title={null} />;
  <x-badge size={null} />;
  // @ts-expect-error: not a valid value
  <x-badge size="l" />;
}

export function svgAttributesTakeTheirValidValues() {
  <g pointer-events="auto" />;
  <text dominant-baseline="text-before-edge" />;
  <text dominant-baseline="text-after-edge" />;
  <animate begin={0} dur={1} end={1} />;
  <feColorMatrix type="saturate" values={0} />;
  <text writing-mode="tb" />;
  <svg role="img" autofocus />;
  <image href="a.png" crossorigin referrerpolicy="no-referrer" />;
  // @ts-expect-error: not a valid value
  <image href="a.png" crossorigin="yes" />;
  // @ts-expect-error: not a valid value
  <g pointer-events="on" />;
}

export function svgPresentationAttributesTakeInherit() {
  <svg direction="inherit" overflow="inherit" visibility="inherit" isolation="inherit">
    <path
      fill-rule="inherit"
      clip-rule="inherit"
      stroke-linecap="inherit"
      stroke-linejoin="inherit"
      paint-order="inherit"
      pointer-events="inherit"
      shape-rendering="inherit"
      vector-effect="inherit"
      color-interpolation="inherit"
      color-interpolation-filters="inherit"
    />
    <text
      alignment-baseline="inherit"
      dominant-baseline="inherit"
      font-style="inherit"
      text-anchor="inherit"
      text-rendering="inherit"
      writing-mode="inherit"
    />
    <image image-rendering="inherit" />
  </svg>;
  <svg overflow="clip" />;
  <image image-rendering="pixelated" />;
  // @ts-expect-error: not a valid value
  <path fill-rule="odd" />;
}

export function eventHandlersTakeStringsOnly() {
  <div onclick="a()" onpointerdown="a()" onwheel="a()" oncopy="a()" onbeforetoggle="a()" />;
  <svg onclick="a()">
    <animate onend="a()" />
  </svg>;
  <body onpageshow="a()" />;
  // @ts-expect-error: a function renders nothing
  <div onclick={() => {}} />;
  // @ts-expect-error: a function renders nothing
  <div onpointerdown={() => {}} />;
  // @ts-expect-error: a function renders nothing
  <svg onclick={() => {}} />;
  // @ts-expect-error: a function renders nothing
  <body onpageshow={() => {}} />;
  // @ts-expect-error: a function renders nothing
  <body ongamepadconnected={() => {}} />;
  // @ts-expect-error: a function renders nothing
  <audio onencrypted={() => {}} />;
  // @ts-expect-error: a function renders nothing
  <video onenterpictureinpicture={() => {}} />;
}

export function ariaAttributesTakeStringsNotBooleans() {
  <div aria-hidden="true" aria-expanded="false" />;
  <svg aria-hidden="true" aria-label="Logo" aria-valuenow={5} />;
  // @ts-expect-error: renders `aria-hidden=""`, which browsers treat as not set
  <div aria-hidden={true} />;
  // @ts-expect-error: renders `aria-hidden=""`, which browsers treat as not set
  <svg aria-hidden={true} />;
  // @ts-expect-error: renders nothing
  <svg aria-expanded={false} />;
}

export function childrenPropIsDeclared() {
  // Needed to type-check children with `"jsx": "preserve"` and the classic runtime. This project
  // is compiled with `"react-jsx"`, which doesn't read it, so only its declaration is checked.
  const name: keyof JSX.ElementChildrenAttribute = "children";
  return name;
}

export function unknownAttributesTakeAnyValue() {
  <div data-config={{ a: 1 }} data-tags={new Set(["a"])} data-url={new URL("https://a.b/")} />;
}

export function childrenDontTakeObjectsWithoutConversion() {
  const url = new URL("https://example.com/");
  createElement("p", null, String(url));
  // @ts-expect-error: a URL isn't a valid child
  createElement("p", null, url);

  const Card = ({ children }: { children?: JSX.Children }) => <div>{children}</div>;
  <Card>{String(url)}</Card>;
  // @ts-expect-error: a URL isn't a valid child
  <Card>{url}</Card>;
}

export function promisesOfElementsAreChildren() {
  const load = async (id: number): Promise<JSX.Element> => <li>{id}</li>;
  const List = ({ children }: { children?: JSX.Children }) => <ul>{children}</ul>;
  const Rows = () => [1, 2].map(load);
  async function* Stream() {
    yield load(1);
  }
  <List>{load(1)}</List>;
  <List>{[1, 2].map(load)}</List>;
  <List>
    <li />
    {[[load(1)]]}
  </List>;
  <Rows />;
  <Stream />;
  createElement("ul", null, load(1), [load(2)]);
  jsxToString([load(1)]);
}

export function componentsReturnChildrenOrPromisesOfThem() {
  type Props = { children?: JSX.Children };
  const Sync = ({ children }: Props): JSX.Children => children;
  const Async = async ({ children }: Props): Promise<JSX.Children> => children;
  const AsyncElement = async ({ children }: Props): Promise<JSX.Element> => children;
  const AsyncUrl = async () => new URL("https://example.com/");
  <Sync>a</Sync>;
  <Async>a</Async>;
  <AsyncElement>a</AsyncElement>;
  createElement(Async, null, "a");
  // @ts-expect-error: a URL isn't a valid child
  <AsyncUrl />;
}

export function renderersTakeWhatComponentsReturn() {
  const Page = async (): Promise<JSX.Children> => <p />;
  jsxToString(Page());
  jsxToStream(Page());
  // @ts-expect-error: a URL isn't a valid child
  jsxToString(new URL("https://example.com/"));
}

export function awaitingElementsAndChildrenTypeChecks(
  element: JSX.Element,
  children: JSX.Children,
) {
  // Fails with TS1062 when a type is a promise of itself.
  return async () => [await element, await children];
}

export function childrenDontTakeBytes(response: Response) {
  const Card = ({ children }: { children?: JSX.Children }) => <div>{children}</div>;
  const Bytes = () => response.body;
  const Text = () => response.body!.pipeThrough(new TextDecoderStream());
  <Text />;
  <Card>{[new Set(["a"]), new Map([["a", 1]]), [1].values().map((id) => <i>{id}</i>)]}</Card>;
  // @ts-expect-error: bytes fail the render
  <Card>{Buffer.from("a")}</Card>;
  // @ts-expect-error: bytes fail the render
  createElement("p", null, new Uint8Array(1));
  // @ts-expect-error: a stream of bytes fails the render
  <Card>{response.body}</Card>;
  // @ts-expect-error: a stream of bytes fails the render
  <Bytes />;
}

export function isJsxNodeNarrows(value: unknown) {
  // @ts-expect-error: unknown has no tag before the check
  void value.tag;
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
