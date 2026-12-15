/**
 * Returns the context for a render: the given `this`, or a new empty object.
 *
 * Calling a render function on a namespace import (`import * as r` then `r.jsxToString(...)`)
 * passes the read-only module namespace as `this`, which doesn't count as a context.
 */
export function resolveContext(thisArg: any): any {
  return thisArg == null || thisArg[Symbol.toStringTag] === "Module" ? {} : thisArg;
}
