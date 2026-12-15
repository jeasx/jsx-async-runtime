# Changelog

## Unreleased

Removes rarely used features to make the runtime smaller and simpler, and renders HTML and XML the same way. Without its JSX types, the runtime shrinks from about 1,400 to 600 lines of code (not counting comments) and from 27 to 16 source files. Removed are:

- streams of markup in `html()` and rendering bytes as text,
- awaiting promises as attribute values,
- reading sync generators one item at a time,
- 16 KB chunks and backpressure in `jsxToStream`, and interrupting pending waits when its reader cancels,
- the `jsxXML` option and the `_jsx`, `_jsxs` and `_Fragment` exports.

Most apps only need to update snapshot tests for the new markup (`hidden=""`, `<br/>`). Check the breaking changes below if you pass streams to `html()`, render bytes or Node.js streams, pass promises as attribute values, render long or endless sync generators, or stream very large pages to slow clients. The other changes only affect unusual setups.

### Breaking changes

- **Same markup for HTML and XML:** the `jsxXML` context option (added in 3.2.0) is no longer needed and is ignored. Markup is now written in a form that is valid in both:
  - `true` attributes render with an empty value, e.g. `hidden=""` instead of `hidden`.
  - Void tags without children are self-closed, e.g. `<br/>` instead of `<br>`.
  - Void tags with children keep them, e.g. `<link>https://example.com/</link>` in a feed instead of `<link>`.
  - Other tags are always closed, also when empty. With `jsxXML: true`, an empty `<entry />` rendered as `<entry/>`; it now renders as `<entry></entry>`, which means the same in XML.
  - `<pre>`, `<textarea>` and `<listing>` no longer get a newline after their start tag (added in 3.0.2). An HTML parser drops a newline right after the start tag, so if the content starts with a newline, add another one, e.g. `<textarea>{"\n" + value}</textarea>`.
- **Bytes are no longer rendered:** a `Uint8Array` or `Buffer` as a child, an attribute value or a chunk of a stream child fails the render with a `TypeError` that explains how to decode it, instead of rendering as UTF-8 text. Decode bytes first:
  - A `fetch()` body: `await response.text()`, or to keep streaming, `response.body.pipeThrough(new TextDecoderStream())`.
  - A file: `await readFile(path, "utf8")`, or `fs.createReadStream(path, "utf8")` for a stream. Without an encoding, a Node.js stream yields `Buffer`s, which fail the render.
  - A `Buffer`: `buffer.toString("utf8")`.

  A `this.jsxToString` override gets bytes as they are instead of decoded text. Bytes from another realm (e.g. a `node:vm` context or a Jest environment) aren't recognized anymore and render as a list of numbers (e.g. `104105`). Like other objects from another realm, convert them first.
- **`html()` accepts strings only:** streams of markup (added in 3.1.0), e.g. `html(response.body)`, render nothing, like any other value that isn't a string. Read the stream first, e.g. `html(await response.text())`. `html(null)` and `html(undefined)` still render nothing.

  In TypeScript, `html()` takes a `string` again, so passing a stream, `null` or `undefined` no longer type-checks, and the `html` property of raw markup in a `this.jsxToString` override is always a string, so overrides no longer need to check for a stream.
- **Sync iterables are read up front:** a generator, an iterator helper (e.g. `users.values().map(...)`) or another iterable child is read in full before its first item renders, like `Array.from()` does, and then rendered like an array. Before, it was read one item at a time. This changes three things:
  - A long generator is held in memory, and `jsxToStream` sends its markup only after reading all of it.
  - An endless generator never ends, also not when the stream's reader cancels.
  - A generator runs its `finally` block once it is read, before its items render. When rendering an item fails, it isn't stopped anymore, since it already ended.

  To stream a long list as it goes, e.g. rows from a database cursor, use an async generator instead: `async function*` instead of `function*`.
- **Promise attributes are no longer awaited:** a promise (or any thenable) as an attribute value, e.g. `<img src={loadImageUrl()} />`, fails the render with a `TypeError` instead of being awaited. Await it in the component first, e.g. `<img src={await loadImageUrl()} />`. For several values, await them together, so they still load in parallel:

  ```jsx
  async function Avatar({ id }) {
    const [src, alt] = await Promise.all([loadSrc(id), loadAlt(id)]);
    return <img src={src} alt={alt} />;
  }
  ```

  In TypeScript, attributes no longer accept `PromiseLike` values. A promise that rejects before rendering gets to it still can't crash Node.
- **Promises are only looked for one level deep:** a promise that rejects before rendering gets to it is still kept from crashing Node when it is passed as a child or prop, in an array (also in nested arrays, e.g. `{ids.map(loadItem)}` next to other children), or as a value of an object prop (e.g. `data={{ user: loadUser() }}`). Promises nested deeper are no longer looked for: in nested objects (e.g. `data={{ profile: { user: loadUser() } }}`, covered up to 5 levels since 3.0.2), in arrays inside objects (e.g. `data={{ users: [p1, p2] }}`), and in `Set`s and `Map`s (e.g. `{new Set(promises)}`). If one of them rejects while an earlier sibling is still rendering, Node crashes with an unhandled rejection. Pass such promises as their own prop or in an array instead.
- **Chunks are sent only when rendering waits:** `jsxToStream` sends the markup so far whenever rendering waits for an async component, a promise child or the next item of an async iterable, but no longer every 16 KB. A page without async work is sent as one chunk when it is done, so chunks can have any size. Strings are never cut, so a chunk never ends in half an emoji. If you forward chunks to a transport with a size limit per message, split them there.

  Rendering also no longer pauses while the stream's reader is behind. Markup a slow client hasn't read yet is queued in memory, at most the whole page, as with `jsxToString`. This matters only for very large streamed pages, e.g. a long export from an async generator sent to a slow client.
- **Void tags in lowercase only:** void tags in uppercase or capitalized (e.g. `createElement("BR")` with a DOM's `tagName`, or `"Br"`) are no longer recognized and get a closing tag: `<BR></BR>` instead of `<BR/>`. A browser reads `</BR>` as another line break, so convert such tag names with `toLowerCase()` first. Tags written in JSX are lowercase and not affected.
- **Underscore exports removed:** `_jsx`, `_jsxs` and `_Fragment` are no longer exported from `jsx-async-runtime/jsx-runtime` and `jsx-async-runtime/jsx-dev-runtime`. Compiled JSX imports `jsx`, `jsxs` and `Fragment` (and renames them locally), so only hand-written imports of the underscore names need to change.
- **Unread streams are left alone:** when a render fails, a stream child that rendering never got to (e.g. a `fetch()` body after an earlier sibling threw, or a child of a tag with an invalid name) is no longer cancelled, and an unread Node.js stream is no longer destroyed. Streams that are being read are still stopped when rendering fails or the reader cancels. An unread `fetch()` body keeps its connection until it is garbage-collected.

  Pass Node.js streams as `Readable.toWeb(stream)`: a Node.js stream that fails (e.g. a missing file) while nothing listens for its errors crashes Node with an unhandled `'error'` event. This already happened before when it failed before rendering got to it, also in a render that succeeds; `Readable.toWeb()` prevents it in all cases.

### Changes

These cover cases that were documented as unsupported or that only affect unusual setups.

- **Cancelling a stream doesn't stop renders inside an override:** a `jsxToString` call inside a `this.jsxToString` override (e.g. one that renders an element and changes its markup) runs to the end in the background when the stream's reader cancels, instead of failing with "Stream cancelled". The stream itself still stops and calls no further components or overrides. A nested render of an endless source (e.g. an async generator that yields forever) never ends then, so don't render endless sources with `jsxToString` inside an override. Since `jsxToString` no longer looks up which stream renders a context, streams that render at the same time with the same context object no longer affect each other.
- **A cancel no longer interrupts a pending wait:** when the stream's reader cancels, rendering stops at its next step, once the promise child, async component or async iterable item it is waiting for settles. Before, that wait ended at once with "Stream cancelled". So a source that waits long for its next item (e.g. a live feed that went quiet, or a `fetch()` body whose server stopped sending) is stopped only when that item arrives, and a promise that never settles keeps the cancelled render in memory, as it already did with `jsxToString`. Give calls that may never settle a timeout, e.g. `fetch(url, { signal: AbortSignal.timeout(5000) })`. Async iterables are now read with `for await`, so when rendering an item fails, the error is reported once the source has stopped (e.g. after an async generator's `finally` block).
- **Nested values in object and array attributes follow `JSON.stringify`:** a value nested in an object or array attribute is converted by plain `JSON.stringify`. A nested BigInt (e.g. `data-x={{ id: 1n }}`) fails the render with JSON's `TypeError` instead of rendering as a string, a nested promise renders as `{}` instead of failing the render, and a nested element renders as its internal fields instead of being left out. Values at the top level of an attribute (e.g. `data-n={10n}` or a promise) render as before. Convert nested values first, e.g. `String(id)` for a BigInt and `await` for a promise.
- **Endless iterables that never wait:** a stream render no longer waits for the event loop every 1,024 items of an iterable. An endless iterable that never waits for I/O or a timer (e.g. an async generator without a real `await`) can't be cancelled anymore and keeps the process busy, as it already did with `jsxToString`. Endless sources that wait between items (e.g. a live feed or a polling loop) still stop when the reader cancels, once their next item arrives.
- **Namespace imports:** with `import * as runtime`, `runtime.jsxToString(...)` and `runtime.jsxToStream(...)` now use the module namespace as their context, instead of a new empty context. Components can read from `this`, but a component that writes to it (e.g. `this.user = "ada"`) fails the render with a `TypeError`, since a namespace can't be extended. Import the functions by name instead, e.g. `import { jsxToString } from "jsx-async-runtime"`, or pass a context with `runtime.jsxToString.call({}, <App />)`.
- **CommonJS interop copies of the module:** when TypeScript's `esModuleInterop`, Babel or esbuild compile `import * as runtime` to a plain object, `runtime.jsxToString(...)` now uses that object as its context, shared by all renders, instead of a new empty context. Import the functions by name instead, e.g. `import { jsxToString } from "jsx-async-runtime"`.

### Internal

- Code that only served the removed features is gone, and internal helpers with a single caller are merged into it. This doesn't change behavior or rendering speed.

## 3.2.1 - 2026-12-14

### Fixes

- Bytes from another realm (e.g. a `Uint8Array` or `Buffer` created in a `node:vm` context or a test runner's sandbox) render as UTF-8 text, like other bytes. Before, they failed the `instanceof Uint8Array` check and rendered as a list of numbers, e.g. `10410560` as a child and `104,105,60` as an attribute value. This applies to children, attribute values, `html()` stream chunks and the text a `this.jsxToString` override gets. Other typed arrays (e.g. a `Uint16Array`) still render as numbers.

## 3.2.0 - 2026-12-12

### New feature

XML mode renders XML instead of HTML, e.g. for an RSS or Atom feed, a sitemap or a standalone SVG file. Switch it on with `jsxXML: true` in the context: `jsxToString.call({ jsxXML: true }, <Feed />)`. A component can also switch it on with `this.jsxXML = true`, which then applies to the tags rendered after it.

In XML mode, there are no void tags, so `<link>https://example.com/</link>` in a feed keeps its content instead of rendering as `<link>`. Tags without children are self-closed (`<link href="/feed" rel="self"/>`), no newline is written after the start tag of `<pre>`, `<textarea>` and `<listing>`, and `true` attributes render as `name=""`. Escaping, `html()`, streaming and `this.jsxToString` overrides work as in HTML. Write the XML declaration and `CDATA` sections with `html()`. Escaping doesn't remove control characters that XML 1.0 doesn't allow (e.g. `\x0b` in user content), so remove them from untrusted text first. See the [README](./README.md#xml) for details.

Only `true` switches XML mode on, and a `jsxXML` inherited from a polluted `Object.prototype` is ignored. Without `jsxXML: true` in the context, nothing changes.

## 3.1.0 - 2026-12-11

### New feature

`html()` also accepts a trusted stream of markup, e.g. a `ReadableStream` like a `fetch()` body or any other async iterable of strings or bytes: `<div>{html((await fetch(url)).body)}</div>`. Its chunks are rendered without escaping as they arrive, and `jsxToStream` sends them as they come. Byte chunks are decoded as UTF-8, also when a character is split between two chunks. Promise chunks are awaited first, and anything that isn't a string or bytes renders nothing. The stream is cancelled like any other stream child when rendering fails or the reader cancels. `html(null)` and `html(undefined)` render nothing, so a response without a body (e.g. a 204) needs no check.

If you only pass strings to `html()` and have no `this.jsxToString` override that reads `jsxElement.html`, nothing changes for you. Otherwise, check your overrides: the `html` property of raw markup can now be a stream instead of a string. In TypeScript, it is typed `string | AsyncIterable<string | Uint8Array>`, so reading it as a string no longer type-checks. At runtime, an override that returns it as is escapes the markup of a stream, since only a returned string is rendered as markup. Pass streams on to the default rendering instead, which calls the override again for each chunk, as `html()` markup with a string. For example, with `<div>{html(response.body)}</div>` and a body of `<b>Hi</b>`:

```jsx
// Before: renders <div>&lt;b&gt;Hi&lt;/b&gt;</div> for a stream.
this.jsxToString = function (jsxElement) {
  if (isJsxNode(jsxElement) && jsxElement.type === "html") {
    return jsxElement.html;
  }
  return jsxToString.call(this, jsxElement);
};

// After: renders <div><b>Hi</b></div>.
this.jsxToString = function (jsxElement) {
  if (isJsxNode(jsxElement) && jsxElement.type === "html" && typeof jsxElement.html === "string") {
    return jsxElement.html;
  }
  return jsxToString.call(this, jsxElement);
};
```

## 3.0.2 - 2026-11-20

### Changes

- `<pre>`, `<textarea>` and `<listing>` now always get a newline right after the start tag, like React does. Browsers drop the first newline there, so a leading newline of the content was lost before (e.g. a `<textarea>` value on every save). What browsers show doesn't change, but the markup does (`<pre>x</pre>` renders as `<pre>\nx</pre>`), so exact-string snapshots of these tags need an update.

### Streaming

- Chunks are at most 16 KB now, also for a single large text child or big #html markup (surrogate pairs are never split).
- The markup rendered so far is sent before an async iterable child (e.g. an async generator or a `ReadableStream`) is asked for its next item, so slow work in the source no longer delays it.
- A cancel now stops an endless iterable (e.g. a generator that yields forever), even when its items render nothing. Before, the render could hang at full CPU. #jsxToString isn't affected and stays sync.
- A `ReadableStream` child is unlocked again when rendering stops early (the render failed or the reader cancelled), not only when it was read to the end. Since it was cancelled, rendering it again renders nothing.
- Streams that render at the same time with the same context object (e.g. one shared by concurrent requests) no longer cancel each other's nested #jsxToString calls (e.g. in a `this.jsxToString` override). Still give each stream its own context: while another stream with the same context is live, a cancelled stream's nested renders keep running. A separate #jsxToString call with the context of a live stream is still stopped by that stream's cancel.

### Error handling

- Promises nested up to 5 levels deep in plain-object props (e.g. `data={{ user: { profile: loadProfile() } }}`) are now guarded when the element is created. Before, only the first level was, so a rejection could crash Node when rendering never got to it (e.g. after an earlier sibling threw). Objects inside arrays, Sets and Maps are still not walked, so passing large data stays cheap.

## 3.0.1 - 2026-11-11

- `jsx()` only guards promises one level deep in a plain object, so one nested deeper (e.g. in `data={[{ p }]}`) could crash Node with an unhandled rejection once the render failed on it. Mark it as handled before failing.
- `readStream()` never called `releaseLock()` once the stream was used up, so a fully rendered `ReadableStream` child stayed locked. Release it on done, like `for await` does.

## 3.0.0 - 2026-11-01

Adds streaming, renders about 2x faster than v2, supports many more child types and closes several injection paths.

### Breaking changes

- **Raw markup needs #html:** write `{html("<!DOCTYPE html>")}` instead of `{{ html: "<!DOCTYPE html>" }}` (import `html` from `jsx-async-runtime`). Plain `{ html }` objects render nothing.
- **Escaping can't be turned off:** removed `this.jsxEscapeHTML`. Wrap trusted markup in #html, or use a `this.jsxToString` override that returns text as is (e.g. for a trusted HTML stream from `fetch()`).
- **`class` and `style` are plain strings:** objects and arrays are no longer converted and render as JSON like other attributes. Use e.g. [clsx](https://github.com/lukeed/clsx) (`class={clsx("a", { b: cond })}`) and string styles (``style={`color: ${color}`}``). TypeScript accepts only strings.
- **Components get `children` as written**, like in React: one child as is, several as an array, no `children` prop without children. Previously always a flattened array without `null` and booleans. Normalize with `[children ?? []].flat()` if you need an array. Overrides and `props.children` also see children as written. Generators passed as children are read at render time, so they can be rendered only once.
- **Text is plain values:** text children are strings, numbers and bigints instead of `{ type: "textNode", text }`; the `textNode` type was removed.
- **#jsxToString can return synchronously:** it returns `string | Promise<string>` and only returns a promise once it hits async work. `await jsxToString(...)` keeps working.
- **Only real elements render:** hand-built objects like `{ type: "tag", tag: "b", props }` render nothing; use #createElement. Copies of real elements (`{ ...element, tag: "i" }`) still render.
- **Invalid component types throw:** a tag that is neither a string nor a function (e.g. `undefined` from a missing import) fails the render with a `TypeError`, like in React, instead of rendering nothing.
- **Void tags ignore children:** `<br>text</br>` renders `<br>`. Void tags are recognized in lowercase, uppercase and capitalized (`<BR />` renders `<BR>`).
- **Override scope:** a `this.jsxToString` override set by a component also applies to the siblings that follow it.
- **Exports:** renamed the `Tag` type to `ElementNode`; removed `jsxsDEV` from `jsx-async-runtime/jsx-dev-runtime` (compiled JSX uses `jsxDEV`).

### New features

- **#jsxToStream** renders to a `ReadableStream<string>`. It sends the markup rendered so far whenever rendering waits for async work, splits large pages into ~16 KB chunks, pauses while the reader is behind, and stops when the reader cancels.
- **#isJsxNode** checks whether a value is an element or #html markup (by Symbol marker, so JSON look-alikes don't count) and narrows the type in TypeScript.
- **New child types:**
  - Promises, e.g. `<div>{promise}</div>`.
  - Iterables like a `Set`, a generator or `map.values().map(...)`.
  - Async iterables like an async generator component or a `ReadableStream`. Items render in order as they arrive; on error or cancel the source is stopped (`return()`), so `finally` blocks run.
  - Bytes (`Uint8Array`, `Buffer`), rendered as escaped UTF-8 text, e.g. `<pre>{response.body}</pre>`.
  - Objects with their own `toString` (`Date`, `URL`, `Error`, your classes), rendered as escaped text. Iterables still render their items, so use e.g. `String(params)` for `URLSearchParams`.
  - Functions, passed to components as render props, e.g. `<Loader>{(data) => <p>{data}</p>}</Loader>`. Tags still render functions as nothing.
- **Promise attributes**, e.g. `<img src={loadImageUrl()} />`. All promise attributes of a tag are awaited in parallel.

### Fixes

**Async and cleanup**

- A promise passed directly to #jsxToString is awaited instead of rendering an empty string.
- Rejected promises in props (directly, in arrays or objects) or in nested arrays returned by components no longer crash Node with an unhandled rejection. The error goes to the render, or to the component when it awaits the promise.
- Streams that are never rendered (a `ReadableStream` or Node.js stream in a void tag, an invalid tag, or after a failed or cancelled render) are cancelled or destroyed, so they don't keep connections or files open.

**Attributes**

- Skipped instead of rendered as garbage: functions and symbols (event handlers no longer print their source), values without their own string form (`Map`, `Set`, plain class instances), and elements or #html markup.
- Bytes render as UTF-8 text instead of `104,105`.
- BigInts inside object or array attributes are encoded as strings instead of failing the render.
- A promise inside an object or array attribute fails with a `TypeError` instead of rendering `{}`.

**Elements and API**

- `key` is never rendered. Components don't receive it in their props when it is written in JSX or passed to #createElement; a `key` that is only spread in (e.g. `<Row {...node} />`) is passed through, so creating elements stays fast. The dev runtime no longer adds its source info as children.
- #createElement no longer modifies the props you pass in, and argument children replace `props.children` like in React (fixes `<Row {...node} key={id}>label</Row>` also rendering `node.children`).
- Array or `Set` props that contain themselves no longer overflow the stack.
- A `this.jsxToString` override that returns a non-string renders it like a child (elements as markup, `false` as nothing).
- #jsxToString and #jsxToStream called without a context, on a namespace import or through CommonJS interop give each render a new empty context. Fixes "Cannot set properties of undefined", data leaking between renders, and slower rendering with fewer stream chunks.
- #escapeEntities converts non-strings with `String()` before escaping, instead of throwing or returning them unescaped.

### Security

- Only markup created by #html is rendered raw. Objects with an `html` key (e.g. parsed JSON) render nothing, and so do non-string values passed to #html.
- Elements carry a Symbol marker, so JSON look-alikes such as `{"type":"tag","tag":"script",...}` render nothing.
- Attribute names with whitespace, quotes, `<`, `>`, `/`, `=`, `&` or control characters are skipped, and invalid tag names are skipped with their children. Valid names like `onmouseover` or `script` still render, so allowlist attributes and tags that come from untrusted input.
- Keys inherited from a polluted `Object.prototype` are ignored.

### Types (jsx.types)

- Async components with a `Promise<JSX.Element>` return type work in JSX; valid tags are described by `JSX.ElementType` (TypeScript 5.1+).
- #jsxToString and #jsxToStream accept a promise of an element.
- Children and attributes accept any thenable (`PromiseLike`); attributes accept `null`; #createElement accepts `null` props.
- `key` is accepted on every component via `JSX.IntrinsicAttributes`.
- Elements are typed as `ElementNode` (with `tag: JSX.ElementType`) and carry a type-only marker, so hand-built elements and `{ html }` objects fail type checks where elements are typed. Children of HTML and SVG tags aren't type-checked.
- Objects with their own `toString` aren't part of the child types; convert them with `String()` first.
- Built-in attribute types moved to the new `JSX.IntrinsicElementAttributes`. Add custom elements there (instead of `JSX.IntrinsicElements`) to get `null` and promise support.
- Stricter attributes: `aria-*` no longer accept booleans, and `contenteditable`, `spellcheck`, `translate` and `writingsuggestions` no longer accept `false`. Use string values like `aria-hidden="true"` or `spellcheck="false"`.
- SVG fixes: `stroke-dashadust` typo (now `stroke-dashadjust`), `foreignObject` not deprecated, `vkern` deprecated, `paint-order` accepts keyword combinations.
- The JSX types are also exported from `jsx-async-runtime/jsx-dev-runtime` (for `"jsx": "react-jsxdev"`).

## 2.3.0 - 2026-10-23

- Improved performance of attribute rendering (~1.5x faster) by avoiding intermediate arrays
- Skip empty style objects and null, undefined or false style values
- Render arrays returned by components (or passed to #jsxToString), awaiting promises inside them
- Render bigint children
- Render 0 as only child (e.g. `<h1>{0}</h1>`)
- Added edge case tests
- @types/node@26.6.5

## 2.2.1 - 2026-09-08

- Removed unnecessary checks for non-zero string length in #jsxToString
- @types/node@26.5.0

## 2.2.0 - 2026-07-12

- Replaced esbuild with typescript@7 for building, delivering unbundled code in dist
- Replaced tsx with typescript for tests and examples
- @types/node@26.1.1

## 2.1.3 - 2026-06-12

- Added `geolocation` as new HTMLElement to jsx.types
- Updated to esbuild@0.28.1, @types/node@25.9.3

## 2.1.2 - 2026-05-04

- Updated to typescript@6.0.3, @types/node@25.6.2
- Ignore CHANGELOG.md for package release

## 2.1.1 - 2026-04-04

- Updated to esbuild@0.28.0, @types/node@25.5.2

## 2.1.0 - 2026-03-24

- Updated all exports and imports to include the `.js` extension, ensuring compatibility with the TypeScript compiler
- Updated to esbuild@0.27.4, @types/node@25.5.0, typescript@6.0.2

## 2.0.3 - 2026-03-05

- Updated to esbuild@0.27.3
- Reformat core code
- Trusted publishing to npm

## 2.0.2 - 2025-12-21

- Updated to esbuild@0.27.2

## 2.0.1 - 2025-11-10

- Updated tsconfig.json (moduleResolution=bundler)
- esbuild@0.27.0

## 2.0.0 - 2025-10-12

- **Breaking change:** escape all HTML entities per default
  - Opt out of escaping with `{ html: "<b>Text</b>" }` in JSX or via global context configuration with `this.jsxEscapeHTML=false`
- Use faster & more robust `escapeHTML` from `fast-escape-html` internally and for exported utility function `escapeEntities`

## 1.0.4 - 2025-08-13

- Updated to typescript@5.9.2 => proper fix for typing error (previously suppressed with ts-expect-error)
- esbuild@0.25.9

## 1.0.3 - 2025-07-09

- Added "selectedcontent" element to jsx.types
- esbuild@0.25.6

## 1.0.2 - 2025-05-28

- esbuild@0.25.5

## 1.0.1 - 2025-05-03

- Consistent naming of internal variables
- Replaced nodemon with esbuild watcher
- esbuild@0.25.3, typescript@5.8.3

## 1.0.0 - 2025-03-15

- Added missing return types
- esbuild@0.25.1, typescript@5.8.2

## 0.8.1 - 2025-02-28

- Use interfaces instead of types for attribute & elements typings, so types can be extended in userland

## 0.8.0 - 2025-02-26

- Consistent use of types instead of interfaces
- Added typings for svg elements & attributes

## 0.7.1 - 2025-01-17

- Build class attribute from array of strings

## 0.7.0 - 2025-01-13

- Improved HTML typings
- Multiple rel attributes
- Allow numbers in object styles
- Use `(string & {})` to allow arbitrary attribute values while preserving code completions
- Removed any-types for SVG & MathML

## 0.6.2 - 2024-12-03

- Updated HTML typings with MDN
- Added deprecated tags & attributes

## 0.6.1 - 2024-12-01

- Fix(escapeEntities): don't escape existing `&amp;` sequence

## 0.6.0 - 2024-11-23

- Removed deprecated alias "renderToString"

## 0.5.2 - 2024-10-04

- Dep. updates

## 0.5.1 - 2024-09-18

- Deps updated

## 0.5.0 - 2024-07-25

- Use "this" to provide a custom jsxToString function which allows to modify/replace existing JSX components, implement helmet like head and more
- Removed Object.freeze for children / props to prepare component interception

## 0.4.2 - 2024-07-12

- Ship non-minified version

## 0.4.1 - 2024-07-11

- Fixed: rendering in Vitest results in undefined

## 0.4.0 - 2024-07-10

- Added option to bind "this" as context to avoid prop drilling

## 0.3.0 - 2024-07-05

- Deprecated unnecessary renderToString() wrapper in favor of jsxToString()

## 0.2.2 - 2024-07-01

- esbuild@0.22.0, nodemon@3.1.4, typescript@5.5.2

## 0.2.1 - 2024-04-24

- Fix: empty class object should omit rendering of class attribute

## 0.2.0 - 2024-04-22

- Change: removed indent option from renderToString
- No paddings / newlines are created anymore by renderer to improve consistency with tools like prettier

## 0.1.8 - 2024-03-23

- typescript@5.4.3

## 0.1.7 - 2024-03-15

- esbuild@0.20.2

## 0.1.6 - 2024-02-28

- `build:esm` with platform=neutral

## 0.1.5 - 2024-02-26

- nodemon@3.1.0

## 0.1.4 - 2024-01-03

- Dep. updates

## 0.1.3 - 2024-01-03

- Organize import in jsx-runtime
- Added more tests

## 0.1.2 - 2023-12-28

- Default `indent = 0`

## 0.1.1 - 2023-12-28

- Fixed bug / revert: boolean elements must be rendered as empty string, otherwise conditionals will render 'false'

## 0.1.0 - 2023-12-28

- Some performance optimizations for jsx-to-string
- Using `<>` doesn't increase indent level anymore

## 0.0.3 - 2023-12-24

- Provide utility function to escape entities

## 0.0.2 - 2023-12-23

- Removed render-error
- Cleanups & refactorings
- Updated docs

## 0.0.1 - 2023-12-22

- Initial release
