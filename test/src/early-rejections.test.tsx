import { createElement, jsxToStream, jsxToString } from "jsx-async-runtime";
import { strict as assert } from "node:assert";
import test from "node:test";
import Timeout from "./components/Timeout.js";
import { delay } from "./helpers/delay.js";
import { equal } from "./helpers/equal.js";
import { renderers } from "./helpers/renderers.js";
import { rejectAfter } from "./helpers/reject-after.js";
import { rejects } from "./helpers/rejects.js";
import { streamToChunks } from "./helpers/stream-to-chunks.js";

// Promises start before rendering reaches them and may reject in the meantime. That must not
// crash Node with an unhandled rejection: the render rejects with the first error it reaches.

test("promise child rejects while an earlier sibling is pending", () =>
  rejects(
    () => (
      <div>
        {delay(30, "a")}
        {rejectAfter(5, "boom")}
      </div>
    ),
    "boom",
  ));

test("nested promise child rejects while an earlier sibling is pending", () => {
  const Slow = () => delay(30, "a");
  return rejects(
    () => (
      <div>
        <Slow />
        <p>{rejectAfter(5, "nested")}</p>
      </div>
    ),
    "nested",
  );
});

test("promise child of a component rejects while an earlier sibling is pending", () => {
  const Slow = () => delay(30, "a");
  const Wrap = ({ children }: { children: JSX.Children }) => <p>{children}</p>;
  return rejects(
    () => (
      <div>
        <Slow />
        <Wrap>{rejectAfter(5, "single child")}</Wrap>
      </div>
    ),
    "single child",
  );
});

test("promise attribute that rejects while an earlier sibling is pending doesn't crash", () =>
  rejects(
    () => (
      <p>
        <Timeout ms={10}>a</Timeout>
        <span title={Promise.reject(new Error("early")) as any}>b</span>
      </p>
    ),
    `Attribute "title" is a promise. Await it in the component first.`,
  ));

test("promise prop rejects while an earlier sibling is pending", () => {
  const Slow = () => delay(30, "a");
  const User = async ({ user }: { user: Promise<{ name: string }> }) => <p>{(await user).name}</p>;
  return rejects(
    () => (
      <div>
        <Slow />
        <User user={rejectAfter(5, "prop")} />
      </div>
    ),
    "prop",
  );
});

test("promise in an array prop rejects while an earlier sibling is pending", () => {
  const Slow = () => delay(30, "a");
  const Users = async ({ users }: { users: Promise<string>[] }) =>
    (await Promise.all(users)).join();
  return rejects(
    () => (
      <div>
        <Slow />
        <Users users={[delay(1, "ada"), rejectAfter(5, "array prop")]} />
      </div>
    ),
    "array prop",
  );
});

test("promise in an object prop rejects while an earlier sibling is pending", () => {
  const Slow = () => delay(30, "a");
  const User = async ({ data }: { data: { user: Promise<{ name: string }> } }) => (
    <p>{(await data.user).name}</p>
  );
  return rejects(
    () => (
      <div>
        <Slow />
        <User data={{ user: rejectAfter(5, "object prop") }} />
      </div>
    ),
    "object prop",
  );
});

test("promise child resolves to an array with a rejecting promise", () => {
  const Slow = () => delay(30, "a");
  // Like `loadIds().then((ids) => ids.map(loadItem))`.
  const loadItems = () => delay(1).then(() => [rejectAfter(5, "resolved array")]);
  return rejects(
    () => (
      <div>
        <Slow />
        {loadItems()}
      </div>
    ),
    "resolved array",
  );
});

test("promise prop resolves to an object with a rejecting promise", () => {
  const Slow = () => delay(30, "a");
  const loadData = async () => ({ user: rejectAfter(5, "resolved object") });
  const User = async ({ data }: { data: Promise<{ user: Promise<string> }> }) => (await data).user;
  return rejects(
    () => (
      <div>
        <Slow />
        <User data={loadData()} />
      </div>
    ),
    "resolved object",
  );
});

test("component returns an array with a rejecting promise", () => {
  const List = () => [delay(30, "a"), rejectAfter(5, "array")];
  return rejects(() => <List />, "array");
});

test("component returns a nested array with a rejecting promise", () => {
  const Slow = () => delay(30, "a");
  const List = () => [<Slow />, [[rejectAfter(5, "nested array")]]];
  return rejects(() => <List />, "nested array");
});

test("component returns an array with a rejecting promise to an override that waits", () => {
  // The promise rejects before the override passes the array on.
  const context = {
    async jsxToString(element: JSX.Element): Promise<string> {
      await delay(20);
      return jsxToString.call(this, element);
    },
  };
  const List = () => [rejectAfter(5, "override")];
  return assert.rejects(async () => jsxToString.call(context, <List />), { message: "override" });
});

test("promise child rejects after an earlier sibling threw", () => {
  const Boom = () => {
    throw new Error("first");
  };
  return rejects(
    () => (
      <div>
        <Boom />
        {rejectAfter(5, "second")}
      </div>
    ),
    "first",
  );
});

test("component returns a nested array with a rejecting promise after a sibling threw", () => {
  const Boom = () => {
    throw new Error("first");
  };
  const List = () => [<Boom />, [rejectAfter(5, "second")]];
  return rejects(() => <List />, "first");
});

test("promise prop rejects after an earlier sibling threw", () => {
  const Boom = () => {
    throw new Error("first");
  };
  const User = async ({ user }: { user: Promise<{ name: string }> }) => <p>{(await user).name}</p>;
  return rejects(
    () => (
      <div>
        <Boom />
        <User user={rejectAfter(5, "second")} />
      </div>
    ),
    "first",
  );
});

type Node = { name: string; self?: Node };

test("object props that reference themselves are fine", () => {
  // Object props are only walked one level deep, so cyclic data can't recurse forever.
  const node: Node = { name: "a" };
  node.self = node;
  const Name = ({ node }: { node: Node }) => node.self?.name;
  return equal(<Name node={node} />, `a`);
});

test("promise props that resolve to an object that holds them are fine", async () => {
  let reads = 0;
  const ready: Promise<object> = Promise.resolve().then(() => store);
  const store = {
    // Ends a loop with an error, since an endless one would block this test forever.
    get ready() {
      if (++reads > 10) {
        throw new Error("loop");
      }
      return ready;
    },
  };
  const Name = async ({ store }: { store: { ready: Promise<object> } }) => {
    await store.ready;
    return "a";
  };
  assert.strictEqual(await jsxToString(<Name store={store} />), "a");
  await delay(5);
  assert.ok(reads <= 10, "looped");
});

test("promise prop that resolves to an object with a getter that throws is fine", async () => {
  const data = Promise.resolve({
    get user() {
      throw new Error("getter");
    },
  });
  const Unused = (_: { data: Promise<object> }) => "a";
  await equal(<Unused data={data} />, `a`);
  // Give an unhandled rejection the chance to fail the test.
  await delay(5);
});

test("array props that contain themselves are fine", () => {
  const list: unknown[] = [];
  list.push("a", list);
  const set = new Set<unknown>();
  set.add("b").add(set);
  type Props = { list: unknown[]; set: Set<unknown>; data: { list: unknown[] } };
  const First = ({ list, set, data }: Props) => `${list[0]}${[...set][0]}${data.list[0]}`;
  return equal(<First list={list} set={set} data={{ list }} />, `aba`);
});

test("promise in an array that contains itself rejects while an earlier sibling is pending", () => {
  const Slow = () => delay(30, "a");
  const list: unknown[] = [];
  list.push(list, rejectAfter(5, "cyclic array"));
  const Item = async ({ list }: { list: unknown[] }) => (await list[1]) as string;
  return rejects(
    () => (
      <div>
        <Slow />
        <Item list={list} />
      </div>
    ),
    "cyclic array",
  );
});

test("promise in an array nested several times rejects while an earlier sibling is pending", () => {
  const Slow = () => delay(30, "a");
  const inner = [rejectAfter(5, "shared array")];
  const Item = async ({ list }: { list: any[] }) => await list[0][0];
  return rejects(
    () => (
      <div>
        <Slow />
        <Item list={[inner, inner, [inner]]} />
      </div>
    ),
    "shared array",
  );
});

// A promise in a plain-object prop must be guarded when the element is created: when rendering
// ends before it is ever rendered, its rejection is nobody's to handle, so Node would crash
// with an unhandled rejection.

test("promise in an object prop rejects after an earlier sibling threw", () => {
  const Boom = () => {
    throw new Error("first");
  };
  const Name = ({ data }: { data: { name: Promise<string> } }) => data.name;
  return rejects(
    () => (
      <div>
        <Boom />
        <Name data={{ name: rejectAfter(5, "object boom") }} />
      </div>
    ),
    "first",
  );
});

test("promise in an object attribute is handled when the tag is invalid", async () => {
  // Rendering succeeds, the attribute is dropped with its invalid tag, and no one ever awaits
  // the promise. Its rejection must still be handled, so it can't crash Node.
  const markup = await Promise.all(
    renderers.map((render) =>
      render(
        createElement("this tag is invalid!", {
          "data-user": { name: rejectAfter(5, "object boom") },
        }),
      ),
    ),
  );
  assert.deepStrictEqual(markup, ["", ""]);
  // Give the late rejection the chance to crash the test, like the rejects helper does.
  await delay(40);
});

test("promise in a cyclic object prop is handled without looping", () => {
  const Boom = () => {
    throw new Error("first");
  };
  const Data = (_: { data: object }) => null;
  return rejects(() => {
    const data: Record<string, unknown> = { name: rejectAfter(5, "cyclic boom") };
    data.self = data;
    return (
      <div>
        <Boom />
        <Data data={data} />
      </div>
    );
  }, "first");
});

test("promise in a nested array is handled when reading the context throws", async () => {
  const context = {
    get jsxToString(): never {
      throw new Error("context");
    },
  };
  await assert.rejects(async () => jsxToString.call(context, [[rejectAfter(5, "late")]]), {
    message: "context",
  });
  await assert.rejects(
    async () => streamToChunks(jsxToStream.call(context, [[rejectAfter(5, "late")]])),
    { message: "context" },
  );
  // Give the late rejection the chance to crash the test, like the rejects helper does.
  await delay(40);
});
