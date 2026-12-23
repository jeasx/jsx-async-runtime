// Compiled with `"jsx": "react"` (see tsconfig.json in this folder), so the JSX here calls
// createElement. TypeScript checks the children of `<>` against the type of `Fragment` there.
import { createElement, Fragment } from "jsx-async-runtime";
import test from "node:test";
import { equal } from "../helpers/equal.js";

const Item = ({ children }: { children: JSX.Children }) => <li>{children}</li>;

test("JSX compiled for the classic runtime type-checks and renders", () =>
  equal(
    <>
      <Item>a</Item>
      <>
        {"b"}
        {1}
      </>
      <></>
      <Fragment key="c">
        <b>c</b>
      </Fragment>
    </>,
    `<li>a</li>b1<b>c</b>`,
  ));
