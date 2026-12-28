/**
 * Creates a function that checks names (tags, attributes) against a pattern and returns
 * the markup `create` builds from a valid name, or `undefined` for an invalid one.
 * The markup is cached, because the same names repeat on every render: a Map lookup is faster
 * than running the regex, and prebuilt markup saves string concatenations.
 */
export function createNameCache<T extends {}>(
  pattern: RegExp,
  create: (name: string) => T,
): (name: string) => T | undefined {
  const cache = new Map<string, T>();
  return (name) => {
    const cached = cache.get(name);
    if (cached !== undefined) {
      return cached;
    }
    if (!pattern.test(name)) {
      return undefined;
    }
    const markup = create(name);
    // Limit the cache (count and name length),
    // so names from untrusted input can't grow it without bound.
    if (name.length <= 128 && cache.size < 1024) {
      cache.set(name, markup);
    }
    return markup;
  };
}
