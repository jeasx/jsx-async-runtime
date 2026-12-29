# jsx-async-runtime

[![npm](https://img.shields.io/npm/v/jsx-async-runtime)](https://www.npmjs.com/package/jsx-async-runtime)
[![license](https://img.shields.io/npm/l/jsx-async-runtime)](LICENSE)

An asynchronous JSX runtime without dependencies, to be used as an HTML template engine on the server or in the browser.

- **Async components**: `await` data right inside your components.
- **Secure by default**: text and attribute values are escaped, invalid tag and attribute names are skipped.
- **Fast**: renders synchronously until it hits an async component, and only then returns a promise.
- **Streaming**: send the markup rendered so far while slow components are still loading.
- **No dependencies**, no virtual DOM, no hooks. Just functions that return markup.

This runtime was initially developed for [Jeasx](https://www.jeasx.dev), but has a value of its own. Its main focus is to keep things simple, reliable, secure and fast. More information about using it as a template engine can be found in the [Jeasx documentation](https://www.jeasx.dev/jsx).

Please have a look at the [CHANGELOG](./CHANGELOG.md) before upgrading your project.

## Contents

- [Installation](#installation)
- [Async components](#async-components)
  - [Iterables and streams](#iterables-and-streams)
  - [Objects as children](#objects-as-children)
  - [The `children` prop](#the-children-prop)
  - [Loading data in parallel](#loading-data-in-parallel)
  - [Promises that reject early](#promises-that-reject-early)
  - [Results and errors](#results-and-errors)
  - [Nesting limit](#nesting-limit)
- [Escaping HTML](#escaping-html)
  - [Scripts and event handlers](#scripts-and-event-handlers)
  - [Building markup as a string](#building-markup-as-a-string)
  - [Untrusted attributes, tags and objects](#untrusted-attributes-tags-and-objects)
  - [URLs and styles](#urls-and-styles)
- [Attributes](#attributes)
- [The `this` context](#the-this-context)
- [Streaming](#streaming)
- [Customizing rendering](#customizing-rendering)
- [XML](#xml)
- [API](#api)
- [Example project](#example-project)

## Installation

```bash
npm i jsx-async-runtime
```

Configure your transpiler to use this package for JSX. With TypeScript or esbuild, add the following options to your `tsconfig.json`:

```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "jsx-async-runtime"
  }
}
```

The example project provides a complete [tsconfig.json](https://github.com/jeasx/jsx-async-runtime/tree/main/example/tsconfig.json) with all required options. For a ready-made setup, check out the [quickstart repository with TypeScript support](https://github.com/jablonski/jsx-async-runtime-quickstart).

Now create a test file (e.g. `src/HelloWorld.jsx`) and run it via `npx tsx src/HelloWorld.jsx`:

```jsx
import { html, jsxToString } from "jsx-async-runtime";

function HelloWorld({ greeting }) {
  return (
    <>
      {html("<!DOCTYPE html>")}
      <html>
        <head>
          <meta charset="utf-8" />
          <title>{greeting}</title>
        </head>
        <body>
          <h1>{greeting}</h1>
        </body>
      </html>
    </>
  );
}

console.log(jsxToString(<HelloWorld greeting="Hello World" />));
```

## Async components

Components can be `async`, so you can load data right where you need it:

```jsx
async function Todos() {
  const { todos } = await (await fetch("https://dummyjson.com/todos")).json();

  return (
    <ul>
      {todos.map(({ todo, completed }) => (
        <li>
          {todo} ({completed ? "yes" : "no"})
        </li>
      ))}
    </ul>
  );
}

console.log(await jsxToString(<Todos />));
```

Promises passed as children are awaited as well, e.g. `<div>{loadGreeting()}</div>`. The output order always matches the order in your JSX. Attribute values aren't awaited: a promise as an attribute value fails the render with a `TypeError`, so await it in the component first, e.g. `<img src={await loadImageUrl()} />`.

### Iterables and streams

Besides arrays, any other iterable can be used as children, e.g. a `Set`, a generator or `users.values().map((user) => <li>{user.name}</li>)`. Components may return them as well. Generators and other iterators are read when they are rendered and can be read only once, so render each one only once. All their items are read before the first one renders, like `Array.from()` does, so a long generator is held in memory and an endless one never ends. To stream a long list as it goes, use an async generator instead.

Async iterables can be used the same way, e.g. an async generator or a `ReadableStream`. Their items are rendered in order as they arrive, and `jsxToStream` sends the markup so far while waiting for each item. An async generator component lets you render rows straight from a paginated API or a database cursor:

```jsx
async function* Users() {
  for await (const user of db.users.find()) {
    yield <li>{user.name}</li>;
  }
}

<ul>
  <Users />
</ul>;
```

If rendering fails or the stream reader cancels, the source is stopped like a `for await` loop does on `break`: an async generator runs its `finally` block and can close the cursor, and a `ReadableStream` is cancelled.

Keep in mind:

- **Cancelling:** A cancel takes effect once the promise or item that rendering waits for arrives, so give calls that may never settle a timeout, e.g. `fetch(url, { signal: AbortSignal.timeout(5000) })`.
- **Unread streams:** A stream child that rendering never got to (e.g. a `fetch()` body after an earlier component threw) is left as it is and keeps its connection until it is garbage-collected, so start such requests inside the component that renders them where you can.
- **Node.js streams:** Pass a Node.js stream (e.g. from `fs.createReadStream(path)`) as `Readable.toWeb(stream).pipeThrough(new TextDecoderStream())`: a Node.js stream that fails (e.g. a missing file) before anything listens for its errors crashes Node. Don't set an encoding on it (e.g. `fs.createReadStream(path, "utf8")`): `Readable.toWeb()` crashes Node when a string arrives while nothing reads the stream, e.g. while an earlier async component is still loading. In TypeScript, import `TextDecoderStream` from `node:stream/web` for this, since the DOM types of the global one don't match.
- **Reading once:** An async iterable can be read only once, so render each one only once.

Bytes (a `Uint8Array` or `Buffer`) can't be rendered as children or as items of a stream child and fail the render with a `TypeError`. Decode them first, e.g. `await readFile(path, "utf8")`, `await response.text()` or, for a stream, `response.body.pipeThrough(new TextDecoderStream())`.

### Objects as children

Objects with their own `toString` method, e.g. a `Date`, `URL`, `Error` or an instance of your own class, render their string form, escaped like any other string: `<p>{new URL("https://example.com")}</p>` renders `<p>https://example.com/</p>`. Plain objects (e.g. parsed JSON) and class instances without their own `toString` render nothing instead of `[object Object]`. Iterables render their items instead, even when they have their own `toString`, so convert them first if you want their string form: a `URLSearchParams` renders `a1b2`, while `{String(params)}` renders `a=1&amp;b=2`. In TypeScript, `createElement` and typed component children don't accept such objects, so convert them first, e.g. `createElement("p", null, String(url))`. Children of HTML and SVG tags in JSX aren't type-checked, since tags accept unknown attributes.

Objects from another realm (e.g. created with `node:vm`, in an iframe or in a Jest test environment) aren't supported and may render differently, e.g. a plain object as `[object Object]`. Convert them to strings or local objects first.

### The `children` prop

A component receives its children as written, like in React and as TypeScript types them: a single child as is (e.g. a string or an element), several children as an array, and no `children` prop without children. So a single function child works as a render prop:

```jsx
async function Loader({ children }) {
  const data = await loadData();
  return children(data);
}

<Loader>{(data) => <p>{data.title}</p>}</Loader>;
```

### Loading data in parallel

Async components run one after another: a component is only called once everything before it has finished rendering. Two sibling components that each wait one second take two seconds in total. To load data in parallel, start the work first and pass the promises down, either as children or as props:

```jsx
function Page() {
  // Both requests start right away and run in parallel.
  const user = loadUser();
  const todos = loadTodos();

  return (
    <main>
      <UserCard user={user} />
      <section>
        {todos.then((todos) => (
          <TodoList todos={todos} />
        ))}
      </section>
    </main>
  );
}

async function UserCard({ user }) {
  const { name } = await user;
  return <h2>{name}</h2>;
}
```

### Promises that reject early

Starting promises early is safe: if one rejects before rendering gets to it, the error is reported when the promise is rendered or awaited, like any other component error, instead of crashing Node as an unhandled rejection. This works for promises in the following places:

| Where the promise is        | Example                                        | Covered                                                              |
| --------------------------- | ---------------------------------------------- | -------------------------------------------------------------------- |
| child or prop               | `<UserCard user={loadUser()} />`               | yes                                                                  |
| array                       | `{ids.map(loadItem)}`                          | yes, also in arrays nested up to 3 levels deep, e.g. `[a, [b, [p]]]` |
| value of an object prop     | `data={{ user: loadUser() }}`                  | yes                                                                  |
| result of a covered promise | `{loadIds().then((ids) => ids.map(loadItem))}` | yes, by the same rules                                               |
| nested object               | `data={{ profile: { user } }}`                 | no                                                                   |
| object inside an array      | `users={[{ avatar }]}`                         | no                                                                   |
| array inside an object      | `data={{ posts: [p] }}`                        | no                                                                   |
| `Set`, `Map` or iterator    | `{new Set([p])}`                               | no                                                                   |

Several children already count as one array level, so next to a sibling only 2 are left, e.g. `<p><Header />{[a, [p]]}</p>`.

Promises in other places aren't looked for, so passing large data stays cheap. Pass such promises as their own prop or in an array instead: if one of them rejects before rendering gets to it, Node crashes with an unhandled rejection.

An array is searched for promises again for every element it is passed to. If many elements need the same large array, wrap it in an object, e.g. `data={{ rows }}`, since arrays inside objects aren't searched.

A lazy promise, which normally starts only when it is awaited (e.g. a postgres.js query), starts as soon as it is passed as a child or prop, even if it is never rendered. To run it only when needed, pass a function that creates it, e.g. ``loadPosts={() => sql`SELECT * FROM posts`}``.

### Results and errors

`jsxToString` returns a plain `string` as long as rendering never had to wait, and a `Promise<string>` as soon as it waits for anything: an async component, a promise child or an async iterable. Using `await` works in both cases.

`jsxToString` never throws. If a component throws (sync or async), it returns a rejected promise, so one `try`/`catch` around `await` handles all errors:

```jsx
try {
  const html = await jsxToString(<App />);
} catch (error) {
  // Handle errors from any component, e.g. render an error page.
}
```

Without `await` (e.g. `jsxToString(...).catch(...)`), check for a string first: a successful sync render returns a string, which has no `.catch()`.

### Nesting limit

Elements can't be nested without limit: at roughly 1,000 levels, the render fails with a `RangeError` ("Maximum call stack size exceeded"), and with a `this.jsxToString` override it can even crash Node. Real pages don't come close, but limit the depth of nested data from users before rendering it, e.g. reply chains in a comment thread or nested arrays in a JSON request body rendered as `{body.tags}`, where a few kilobytes are enough.

## Escaping HTML

All text and attribute values are HTML-escaped by default to prevent cross-site scripting. To include a literal HTML snippet (e.g. the doctype or WYSIWYG content from a CMS), wrap it in `html()`:

```jsx
import { html } from "jsx-async-runtime";

<div>{html("<p>Some <b>HTML</b> from a CMS</p>")}</div>;
```

Only markup created by `html()` is rendered raw. Plain objects like `{ html: "..." }` render nothing, so data parsed from JSON (e.g. a request body like `{"text": {"html": "<script>..."}}`) can't inject markup when passed as a child.

Escaping can't be turned off for the whole page, so a `<p>{comment}</p>` can't render unescaped by accident.

### Scripts and event handlers

The text content of `<script>` and `<style>` is escaped like any other text, so `<script>{"if (a < b) {}"}</script>` renders `if (a &lt; b) {}`, which breaks the code. Wrap inline scripts and styles in `html()`:

```jsx
<script>{html(`if (a < b) { console.log("ok"); }`)}</script>
<style>{html(`a > span { color: red; }`)}</style>
```

Never put untrusted input into an inline script, with or without `html()`. Escaping doesn't help there, since code can do without the escaped characters: ``<script>{`const id = ${id};`}</script>`` with `"1;alert(1)"` runs the `alert`. To pass data to a script, use JSON with `<` escaped, so a value containing `</script>` can't end the script early:

```jsx
<script>{html(`const data = ${JSON.stringify(data).replaceAll("<", "\\u003c")};`)}</script>
```

Event handlers are code as well, and escaping doesn't protect them: the browser decodes the value before running it, so ``onclick={`remove('${name}')`}`` with `"'+alert(1)+'"` runs the `alert`. Never build a handler from untrusted input. Pass the value in a `data-*` attribute instead and read it in the handler:

```jsx
<button data-name={name} onclick="remove(this.dataset.name)">
  Remove
</button>
```

### Building markup as a string

When you build markup as a string yourself, escape untrusted values in it with `escapeEntities`:

```jsx
import { escapeEntities, html } from "jsx-async-runtime";

<div>{html(`<p>Hello <b>${escapeEntities(user.name)}</b></p>`)}</div>;
```

`html()` accepts only strings, anything else renders nothing. To include trusted markup from a stream, e.g. a `fetch()` body from your own backend, read it first: `html(await response.text())`.

### Untrusted attributes, tags and objects

Attribute values are always escaped. Tag and attribute names containing whitespace, quotes, `<`, `>`, `/`, `=`, `&` or control characters are skipped, as are tag names that don't start with an ASCII letter. A skipped tag is left out together with its children. This way, a name from untrusted input can't break out of the tag and inject markup.

Valid names are still rendered as written, and some of them run code. Spreading untrusted data onto an element, e.g. `<div {...body} />` with a request body like `{"onmouseover": "alert(1)"}`, adds a working event handler, and `srcdoc` on an `<iframe>` runs any script in its value. Dynamic tags work the same way: `createElement(props.as, null, text)` with `"script"` as the tag runs `text` as code. An attribute written after such a spread isn't safe either: names are rendered as written, and browsers keep the first of two names that differ only in case, so `<a {...body} href="/home">` with `{"HREF": "javascript:alert(1)"}` links to the script. For the same reason, a case-sensitive filter (e.g. dropping keys that start with `on`) misses `ONCLICK`. Pass only the attributes you expect, and allow only known tags:

```jsx
// Pick known attributes instead of spreading untrusted data.
<div title={body.title} lang={body.lang} />;

// Allow only known tags for a dynamic tag name. TypeScript rejects `<Heading>` here.
const Heading = ["h1", "h2", "h3"].includes(level) ? level : "h2";
createElement(Heading, null, text);
```

Only elements created by JSX or `createElement` are rendered. Objects that merely look like elements, e.g. `{ "tag": "script", ... }` parsed from a request body, render nothing, so user data passed as a child can't inject tags. To build elements in code, use `createElement`.

### URLs and styles

Escaping doesn't check what a value means. URLs are not validated, so `href={userInput}` can still contain a `javascript:` link. Check URLs from untrusted sources yourself (e.g. allow only `http:` and `https:`).

Styles aren't checked either. Style values are escaped for HTML, but not checked as CSS, so ``style={`color: ${userInput}`}`` with `"red; background: url(https://evil.example)"` adds a second property. Don't put untrusted input into styles, or allow only known values (e.g. a list of colors).

## Attributes

Attributes use their HTML names (`class`, `for`, `onclick`), not the React names (`className`, `htmlFor`, `onClick`).

| Value                                           | Renders as                                                    |
| ----------------------------------------------- | ------------------------------------------------------------- |
| `"text"`                                        | `name="text"` (escaped)                                       |
| `true`                                          | `name=""`                                                     |
| `false`, `null`, `undefined`                    | nothing                                                       |
| function or symbol                              | nothing                                                       |
| element or `html()`, e.g. `title={<b />}`       | nothing                                                       |
| promise, e.g. `title={loadTitle()}`             | fails the render with a `TypeError`, await it first           |
| plain object or array                           | JSON, e.g. `data-config="{&quot;a&quot;:1}"`                  |
| `Map`, `Set` or other object without `toString` | nothing                                                       |
| anything else (`URL`, `Date`, numbers, bytes)   | its string form, e.g. `href={new URL("https://example.com")}` |

The table shows how values render at runtime. TypeScript is stricter: known attributes accept only their HTML value types, e.g. `href` and `title` accept strings, so convert other values first, e.g. `href={String(url)}`. Unknown attributes like `data-*` accept any value.

Unknown elements accept any attributes. To type-check your own, e.g. a custom element, declare them:

```ts
declare global {
  namespace JSX {
    interface IntrinsicElementAttributes {
      "x-badge": { size?: "s" | "m" } & HTMLAttributes;
    }
  }
}
```

Some attributes need the words `"true"` or `"false"`, so write them as strings, e.g. `aria-hidden="true"`, `aria-expanded={isOpen ? "true" : "false"}` or `draggable="true"`. A boolean doesn't work there, unlike in React: `aria-hidden={true}` renders `aria-hidden=""`, which browsers treat as not set, and `aria-expanded={false}` renders nothing. TypeScript reports booleans for these attributes.

`class` and `style` are plain string attributes, like in HTML. Objects and arrays follow the rules above, so `class={{ active: true }}` renders JSON, not `class="active"`. To build class names from conditions, use a library like [clsx](https://github.com/lukeed/clsx), e.g. `class={clsx("btn", { active: isActive })}`. Write styles as strings, e.g. ``style={`--columns: ${n}; gap: 1rem`}``. `key` is accepted (e.g. when mapping lists), but never rendered as an attribute.

The table applies to the attribute value itself. Values nested in an object or array attribute are converted by `JSON.stringify` and follow its rules instead: a `Map` or `Set` becomes `{}`, a `Uint8Array` becomes `{"0":104,"1":105}`, a `Buffer` becomes `{"type":"Buffer","data":[104,105]}`, a `Date` becomes its ISO string, a promise becomes `{}`, and an element becomes its internal fields. Functions are left out of objects and become `null` in arrays, and a BigInt fails the render with a `TypeError`. Convert such values first, e.g. `data-tags={[...tags]}` for a `Set` or `String(id)` for a BigInt. An object that contains itself (e.g. a row that references its parent) can't be converted and fails the render with a `TypeError`, like `JSON.stringify` does.

Void tags like `<br />`, `<img />` or `<meta />` without children are self-closed, e.g. `<br/>`. Other tags always get a closing tag, e.g. `<div></div>`, since an HTML parser reads `<div/>` as a start tag. Void tags with children are rendered as written, e.g. `<link>https://example.com/</link>`, which is needed in XML. Void tags are only recognized in lowercase, as written in JSX. When you build elements from tag names in other case, e.g. from a DOM's `tagName` (`"BR"`), convert them first with `toLowerCase()`: `createElement("BR")` renders `<BR></BR>`, which a browser reads as two line breaks.

The content of `<pre>`, `<textarea>` and `<listing>` is rendered as it is. An HTML parser drops a newline right after their start tag, so start content that begins with a newline with an extra one, e.g. `<textarea>{"\n" + value}</textarea>`.

## The `this` context

When you call `jsxToString.call(context, jsx)`, every component receives `context` as `this`. Use it to share data with deeply nested components instead of passing props through every level:

```jsx
function App({ user }) {
  this.user = user;
  return <Layout />;
}

function Greeting() {
  return <p>Hello {this.user.name}</p>;
}
```

Components using `this` must be regular `function`s, not arrow functions.

In TypeScript, declare the type of `this` as the first parameter. It exists only in types, so JSX and the component's props aren't affected:

```tsx
type Context = { user: User };

function App(this: Context, { user }: { user: User }) {
  this.user = user;
  return <Layout />;
}

function Greeting(this: Context) {
  return <p>Hello {this.user.name}</p>;
}

const html = await jsxToString.call({}, <App user={user} />);
```

Without it, using `this` in a component is an error in projects with `strict`. TypeScript doesn't check that the context you pass to `.call()` matches the type, so declare properties as optional if they may be missing.

Create a new context object for each render (e.g. per request), so data doesn't leak between them. Without `.call()`, e.g. `jsxToString(<App />)`, each render gets a new empty context. Don't call it as a method of a shared object, though: with `const views = { jsxToString }`, `views.jsxToString(<App />)` uses `views` as the context of every render, so one request can show the data of another. The same goes for `jsxToStream`. Call `views.jsxToString.call({}, <App />)` instead.

With `import * as runtime`, `runtime.jsxToString(<App />)` uses the module namespace as its context, which components can't write to, so import the functions by name or pass a context with `.call({}, …)`.

## Streaming

Instead of waiting for the complete document, you can stream the markup with `jsxToStream`. It renders in the same order as `jsxToString`, but returns a `ReadableStream<string>`. Markup rendered so far is sent as a chunk whenever rendering waits for an async component, a promise or the next item of an async iterable, so the browser can start loading styles and scripts from the `<head>` while slow data is still being fetched. A page without async components is sent as one chunk when it is done. Rendering doesn't pause for a client that is slow to read: markup the client hasn't read yet is kept in memory, at most the whole page, as with `jsxToString`.

```jsx
import { jsxToStream } from "jsx-async-runtime";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

createServer(async (request, response) => {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  try {
    await pipeline(Readable.fromWeb(jsxToStream(<App />)), response);
  } catch (error) {
    // A component threw or the client disconnected; the response is already closed.
    console.error(error);
  }
}).listen(3000);
```

Use `pipeline` rather than `.pipe()`: it closes the response when a component throws and stops rendering when the client disconnects. `.pipe()` doesn't handle stream errors, so a single failing component would crash the server.

In TypeScript with `strict`, `Readable.fromWeb()` needs a cast, since the DOM types of the global `ReadableStream` don't match: `Readable.fromWeb(jsxToStream(<App />) as ReadableStream)`, with `import type { ReadableStream } from "node:stream/web"`.

The web `Response` API (e.g. in Deno, Bun, Cloudflare Workers or Hono) expects bytes, so encode the markup with a `TextEncoderStream`:

```jsx
// e.g. in the fetch handler of your runtime or framework
const stream = jsxToStream(<App />).pipeThrough(new TextEncoderStream());
return new Response(stream, {
  headers: { "Content-Type": "text/html; charset=utf-8" },
});
```

Things to keep in mind:

- Once a chunk is sent, it can't be changed. If a component throws, the stream ends with an error after the chunks already sent, so the response can't switch to an error page anymore.
- Patterns that change the markup after rendering (like the head unification in the [example project](https://github.com/jeasx/jsx-async-runtime/tree/main/example)) don't work with streaming.
- A `this.jsxToString` override is still honored, but returns a string, so everything it renders is sent at once when it returns instead of streaming while it renders. When the client disconnects, rendering stops at the next component or override call, but a `jsxToString` call running inside the override isn't stopped and runs to the end in the background.

## Customizing rendering

Set `this.jsxToString` to intercept the rendering of every nested element. Call the original `jsxToString` to fall back to the default rendering:

```jsx
import { isJsxNode, jsxToString } from "jsx-async-runtime";

const context = {
  jsxToString(jsxElement) {
    if (isJsxNode(jsxElement) && jsxElement.tag === "script") {
      return ""; // drop all scripts
    }
    return jsxToString.call(this, jsxElement);
  },
};

const html = await jsxToString.call(context, <App />);
```

The override receives everything that is about to be rendered:

- **Elements:** `{ tag, props }`. Check for them with `isJsxNode` before reading `tag` or `props`; in TypeScript, it also narrows the type, so `jsxElement.tag` type-checks.
- **Raw markup:** `html()` markup arrives as one element with the markup string in `jsxElement.html`.
- **Other children as written:** strings, numbers, (nested) arrays, `null` or `false`. The items of an array can still be promises: pass an array on to `jsxToString.call(this, array)`, which calls the override again for each item, resolved.

A promise is awaited before it reaches the override, so an override doesn't have to handle one.

An override returns a string of markup, which is rendered as is, or a promise of one. Anything else it returns is rendered like a child: an element (e.g. a replacement) as markup, a number as text, and `null`, `undefined` and `false` as nothing.

Write the override as a method or a regular `function`, like above. An arrow function takes `this` from the surrounding code, where it is often `undefined`. Then `jsxToString.call(this, jsxElement)` loses the context without an error: nested elements render without the override (e.g. scripts are no longer dropped) and without your data. In an arrow function, pass the context by name instead, e.g. `jsxToString.call(context, jsxElement)`.

**Returned strings are not escaped.** Text children reach the override unescaped, so returning one as is or changed (e.g. `return jsxElement.trim()`) renders user input as raw markup. Escape text yourself, or pass it on to the default rendering:

```jsx
if (typeof jsxElement === "string") {
  return escapeEntities(jsxElement.trim()); // or: jsxToString.call(this, jsxElement.trim())
}
```

This lets you patch markup you don't control (e.g. third-party components) or collect elements during rendering. The [example project](https://github.com/jeasx/jsx-async-runtime/tree/main/example) uses it to replace components for a custom theme and to merge all `<head>` elements into one.

## XML

The markup is valid in HTML and XML, so XML needs no option, e.g. an RSS or Atom feed, a sitemap or a standalone SVG file:

```jsx
import { html, jsxToString } from "jsx-async-runtime";

function Feed({ posts }) {
  return (
    <>
      {html(`<?xml version="1.0" encoding="UTF-8"?>`)}
      <rss version="2.0">
        <channel>
          <title>Blog</title>
          <link>https://example.com/</link>
          {posts.map((post) => (
            <item>
              <title>{post.title}</title>
              <link>{post.url}</link>
            </item>
          ))}
        </channel>
      </rss>
    </>
  );
}

const xml = await jsxToString(<Feed posts={posts} />);
```

This works since tags are rendered in a form both share: void tags with children keep them (e.g. `<link>` in a feed), tags without children are self-closed only if they are void in HTML (`<link href="/feed" rel="self"/>`) and closed otherwise (`<entry></entry>`, the same in XML), and `true` attributes render as `name=""`. Text and attribute values are escaped with entities that are valid in XML. Write the XML declaration, `CDATA` sections, comments and processing instructions with `html()`.

Escaping doesn't remove characters that XML 1.0 doesn't allow at all, e.g. control characters like `\x0b` or `\x1b` that sometimes appear in user content, and an XML parser rejects a document that contains one. Remove them from untrusted text first, e.g. `text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "")`. In TypeScript, tags with an HTML name keep the attribute types of HTML, e.g. `<link>` in a feed.

## API

| Export                                   | Description                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------- |
| `jsxToString.call(context, jsx)`         | Renders to `string`, or `Promise<string>` if rendering had to wait.             |
| `jsxToStream.call(context, jsx)`         | Renders to a `ReadableStream<string>`, sending chunks whenever rendering waits. |
| `html(markup)`                           | Marks a string of markup as raw, rendered without escaping.                     |
| `escapeEntities(input)`                  | Escapes `&`, `<`, `>`, `"` and `'` in a string.                                 |
| `isJsxNode(value)`                       | Checks for an element or `html()` markup; look-alikes from JSON don't count.    |
| `createElement(tag, props, ...children)` | Creates an element without JSX syntax (classic runtime).                        |
| `Fragment`                               | Fragment tag for `createElement`, e.g. `createElement(Fragment, null, a, b)`.   |

Context properties read by the runtime:

| Property      | Description                                                                                  |
| ------------- | -------------------------------------------------------------------------------------------- |
| `jsxToString` | Override for rendering nested elements. See [Customizing rendering](#customizing-rendering). |

## Example project

The [example project](https://github.com/jeasx/jsx-async-runtime/tree/main/example) shows async components, escaping, the `this` context and `this.jsxToString` overrides in a small web server. Here is a simplified version:

```jsx
import { html, jsxToString } from "jsx-async-runtime";

export default function App() {
  return (
    <>
      {html("<!DOCTYPE html>")}
      <html>
        <head>
          <meta charset="utf-8" />
          <title>Todos</title>
        </head>
        <body>
          <Header label="<Todos>" />
          <TodoList quantity={3} />
        </body>
      </html>
    </>
  );
}

function Header({ label }) {
  return (
    <section style="background-color: red; padding-bottom: 1rem">
      <h1 style="color: white; text-align: center">{label}</h1>
    </section>
  );
}

async function TodoList({ quantity }) {
  const { todos } = await (await fetch("https://dummyjson.com/todos")).json();

  return (
    <table class="table">
      <thead class="thead sticky">
        <tr>
          <th>Label</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody class="tbody striped">
        {todos.slice(0, quantity).map(({ todo, completed }) => (
          <tr>
            <td>{todo}</td>
            <td>{completed ? "yes" : "no"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

console.log(await jsxToString(<App />));
```

## License

MIT
