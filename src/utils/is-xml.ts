// Module-local, like the other `hasOwnProperty` copies, since this runs for every tag.
const hasOwnProperty = Object.prototype.hasOwnProperty;

/**
 * Checks whether tags are rendered as XML, i.e. the context sets `jsxXML: true`.
 * It is read for every tag, so a component can switch it on for the tags it renders
 * (e.g. a route that returns a feed).
 *
 * Only `true` counts, and not when it comes from a polluted `Object.prototype`
 * (e.g. a naive deep merge of a request body like `{"__proto__": {"jsxXML": true}}`):
 * XML mode in an HTML page self-closes empty tags, and the HTML parser reads `<script/>` or
 * `<textarea/>` as a start tag, which swallows the rest of the page.
 */
export function isXML(context: any): boolean {
  return (
    context.jsxXML === true &&
    (hasOwnProperty.call(context, "jsxXML") || (Object.prototype as any).jsxXML !== true)
  );
}
