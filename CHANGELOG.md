# Changelog

## Unreleased

Most pages render about 15% faster than with 4.0.2. The markup doesn't change. Compared to 3.2.1, the benchmark cases render about 30% faster on average.

### Changes

- The markup of tag and attribute names (e.g. `<div`, `</div>` and ` class="`) is cached instead of built again for every element. Pages that consist mostly of `html()` markup render about as fast as before.

## 4.0.2 - 2026-12-26

Fixes Node crashes caused by promises that reject early, stops more streams when the client disconnects, and makes the JSX types more accurate. The markup doesn't change, so projects without type checks can update as they are. With TypeScript, more valid code type-checks, but you may see new errors. Most of them point to code that already didn't work, e.g. a function as an event handler, which renders nothing. The main exception is sync components that return their `children`: they work, but may need `: JSX.Children` as their return type.

### Fixes

- Promises that reject early no longer crash Node when another promise resolves to them (e.g. `{loadIds().then((ids) => ids.map(loadItem))}`), after the client disconnected, or with a `this.jsxToString` override.
- Streams that arrive after the client disconnected are now also cancelled inside async iterables and with a `this.jsxToString` override.
- The README recommended `Readable.toWeb(fs.createReadStream(path, "utf8"))`, which can crash Node. Use `Readable.toWeb(fs.createReadStream(path)).pipeThrough(new TextDecoderStream())` instead.

### TypeScript

Now accepted:

- `Promise<JSX.Element>` as a child, also in arrays, e.g. `<List>{ids.map(loadRow)}</List>`.
- `<Fragment>` with children or a `key`.
- `undefined` as an attribute value with `exactOptionalPropertyTypes`.
- More valid attribute values, e.g. `<iframe sandbox />`, `crossorigin={isRemote}`, `<form method="POST">` and `fill-rule="inherit"`.
- `Promise<JSX.Children>` in `jsxToString` and `jsxToStream`, e.g. `jsxToString(Page())`.

New errors for mistakes that were missed before:

- Functions as event handlers on SVG tags and for newer events. Write a string: `onclick="save()"`.
- Booleans in `aria-*` attributes on SVG tags. Write a string: `aria-hidden="true"`.
- Bytes as children of components or passed to `createElement`, `jsxToString` and `jsxToStream`, e.g. a `Buffer` or `response.body`. In HTML tags, e.g. `<p>{buffer}</p>`, they still type-check, but fail the render. Decode them first: `response.body.pipeThrough(new TextDecoderStream())`.
- Sync components annotated with `: JSX.Element` that return `children` typed as `JSX.Children`. Annotate them with `: JSX.Children`.
- Wrong children of components, with `"jsx": "preserve"` and the classic runtime.
- `blocking="script"` and `blocking="style"`. Only `blocking="render"` is valid.
- Invalid values of attributes that weren't known before: `command`, `commandfor`, `closedby`, `headingoffset`, `headingreset`, `shadowrootcustomelementregistry`, `autocorrect` on every HTML tag, `media` on `<meta>`, and `role`, `autofocus`, `crossorigin`, `referrerpolicy`, `text-overflow` and `white-space` on SVG tags.

Editors now mark `<fencedframe>`, `attributionsrc` and `browsingtopics` as deprecated, and no longer `requiredExtensions` and `baseline-shift`.

## 4.0.1 - 2026-12-22

### Fixes

- A stream child that rendering gets to after the stream's reader cancelled is cancelled now, like a stream child being read. Before, it was left as it was, so a `fetch()` body kept its connection until it was garbage-collected, e.g. from a component like `async function Proxy() { return (await fetch(url)).body.pipeThrough(new TextDecoderStream()); }` when the client disconnected during the `fetch()`.

## 4.0.0 - 2026-12-16

Removes rarely used features to make the runtime smaller (about 60% less code without its JSX types), and renders HTML and XML the same way. Rendering is about 15% faster, and about 30% faster when the runtime is bundled with esbuild. Most apps only need to update snapshot tests for the new markup (`hidden=""`, `<br/>`). The other breaking changes matter only if you pass streams to `html()`, render bytes or Node.js streams, pass promises as attribute values, render long or endless sync generators or stream very large pages to slow clients.

### Breaking changes

- **Same markup for HTML and XML:** the `jsxXML` option (3.2.0) is ignored. `true` attributes render as `hidden=""`. Void tags without children are self-closed (`<br/>`), and void tags with children keep them (`<link>https://example.com/</link>`). Other tags are always closed, also when empty (`<entry></entry>` instead of `<entry/>` with `jsxXML`). `<pre>`, `<textarea>` and `<listing>` no longer get a newline after the start tag (3.0.2), so if the content starts with a newline, add another: `<textarea>{"\n" + value}</textarea>`.
- **Void tags in lowercase only:** `"BR"` or `"Br"` (e.g. a DOM's `tagName`) render as `<BR></BR>`, which a browser reads as two line breaks. Convert them with `toLowerCase()`. Tags written in JSX aren't affected.
- **Bytes are no longer rendered:** a `Uint8Array` or `Buffer` as a child or a stream chunk fails the render with a `TypeError` instead of rendering as UTF-8 text, and a `this.jsxToString` override gets it undecoded. As an attribute value, a `Uint8Array` renders its numbers (`104,105`) and a `Buffer` still its UTF-8 text. Bytes from another realm (e.g. `node:vm` or Jest) aren't recognized and render as numbers (`104105`). Decode first: `await response.text()` or `response.body.pipeThrough(new TextDecoderStream())`, `readFile(path, "utf8")` or `fs.createReadStream(path, "utf8")`, `buffer.toString("utf8")`.
- **`html()` accepts strings only:** a stream (3.1.0) renders nothing, like any other value that isn't a string. Use `html(await response.text())`. `html(null)` and `html(undefined)` still render nothing. In TypeScript, `html()` takes a `string` (no stream, `null` or `undefined`), and the `html` property in a `this.jsxToString` override is always a string.
- **Promise attributes are no longer awaited:** `<img src={loadImageUrl()} />` fails the render with a `TypeError`, and TypeScript no longer accepts `PromiseLike` attribute values. Await in the component, with `Promise.all()` to keep several loads parallel: `const [src, alt] = await Promise.all([loadSrc(id), loadAlt(id)]);`.
- **Promises are only looked for one level deep:** a promise that rejects before rendering gets to it still can't crash Node as a child or prop, in arrays nested up to 3 levels deep, or as a value of an object prop (`data={{ user: loadUser() }}`). Deeper ones can: in nested objects (covered up to 5 levels since 3.0.2), arrays nested deeper, arrays inside objects, `Set`s and `Map`s. Pass such promises as their own prop or in an array.
- **Sync iterables are read up front:** generators, iterator helpers (e.g. `users.values().map(...)`) and other iterable children are read in full, like `Array.from()`, before their first item renders. A long generator is held in memory and streamed only when read, an endless one never ends (also not on cancel), and its `finally` block runs before its items render, so a failing item no longer stops it. To stream long lists, e.g. from a database cursor, use `async function*`.
- **Chunks are sent only when rendering waits:** `jsxToStream` sends the markup so far when it waits for an async component, a promise child or an async iterable item, but no longer every 16 KB, so a page without async work is one chunk. Strings are never cut. Split chunks yourself for transports with a message size limit. There is no backpressure anymore: markup a slow client hasn't read is queued in memory, up to the whole page.
- **Unread streams are left alone:** when a render fails, stream children it never got to are no longer cancelled (or destroyed, for Node.js streams), so an unread `fetch()` body keeps its connection until it is garbage-collected. Streams being read are still stopped. Pass Node.js streams as `Readable.toWeb(stream)`: a Node.js stream that fails (e.g. a missing file) while nothing listens crashes Node with an `'error'` event, as it already could before.
- **Underscore exports removed:** import `jsx`, `jsxs` and `Fragment` instead of `_jsx`, `_jsxs` and `_Fragment` from `jsx-async-runtime/jsx-runtime` and `jsx-async-runtime/jsx-dev-runtime`. Compiled JSX isn't affected.

### Changes

These only affect unusual setups or cases documented as unsupported.

- **A cancel no longer interrupts a pending wait:** after the stream's reader cancels, rendering stops once the promise child, async component or async iterable item it waits for settles, instead of at once with "Stream cancelled". A quiet live feed or a stalled `fetch()` body stops only when its next item arrives, and a promise that never settles keeps the render in memory, so give such calls a timeout, e.g. `fetch(url, { signal: AbortSignal.timeout(5000) })`. Async iterables are read with `for await`, so an error while rendering an item is reported once the source has stopped (e.g. after an async generator's `finally` block).
- **Endless iterables that never wait:** stream renders no longer yield to the event loop every 1,024 items, so an endless iterable without real I/O or timers (e.g. an async generator without a real `await`) can't be cancelled and keeps the process busy, as with `jsxToString`.
- **Cancelling doesn't stop renders inside an override:** a `jsxToString` call inside a `this.jsxToString` override runs to the end in the background after a cancel, instead of failing with "Stream cancelled". The stream itself calls no further components or overrides. Don't render endless sources with `jsxToString` inside an override. Streams rendering at the same time with the same context object no longer affect each other.
- **Nested values in object and array attributes follow `JSON.stringify`:** a nested BigInt (`data-x={{ id: 1n }}`) fails the render with JSON's `TypeError`, a nested promise renders as `{}`, and a nested element as its internal fields. Top-level values render as before. Convert nested values first, e.g. `String(id)` or `await`.
- **Namespace imports as context:** with `import * as runtime`, `runtime.jsxToString(...)` and `runtime.jsxToStream(...)` use the module namespace as their context instead of a new empty one, so writing to `this` fails with a `TypeError`. When CommonJS interop (TypeScript's `esModuleInterop`, Babel or esbuild) turns the namespace into a plain object, that object is the context shared by all renders. Import the functions by name instead, or use `runtime.jsxToString.call({}, <App />)`.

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
