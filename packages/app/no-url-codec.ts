/**
 * Stands in for `mdurl` and `punycode.js` in the built app. markdown-it only uses them to
 * rewrite addresses, which the editor replaces (`markdown/md.ts`) to keep them as written.
 */
const unused = (): never => {
  throw new Error("Addresses are kept as written");
};

export const encode = unused;
export const decode = unused;
export const parse = unused;
export const format = unused;
export default { toASCII: unused, toUnicode: unused };
