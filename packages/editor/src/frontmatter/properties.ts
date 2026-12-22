/**
 * The frontmatter block as a list of properties, edited line by line: changing one property
 * rewrites only that key's lines. Other keys, comments, nesting, case, quoting and line
 * endings stay byte-identical.
 */

export interface Property {
  /** The key as written. */
  key: string;
  /** Values for display: list items, a `[a, b]` list, or one scalar. */
  values: string[];
}

interface Located extends Property {
  /** Line range in the body, end exclusive. */
  start: number;
  end: number;
}

interface Block {
  open: string;
  body: string[];
  close: string;
  eol: string;
}

const keyLine = /^([^\s#\-'"][^:#]*?|'[^']*'|"[^"]*")[ \t]*:(?:[ \t]+(.*))?$/;
const continuation = /^([ \t]+\S|-[ \t]|-$)/;

/** Split `---\n...\n---` into its fence lines and body lines (each line keeps its EOL). */
function split(block: string): Block {
  const lines = block.match(/[^\r\n]*(?:\r\n|\n|\r|$)/g)?.filter((line) => line !== "") ?? [];
  const eol = /\r\n/.test(block) ? "\r\n" : "\n";
  const open = lines.shift() ?? `---${eol}`;
  const close = lines.pop() ?? "---";
  return { open, body: lines, close, eol };
}

function stripEol(line: string): string {
  return line.replace(/\r?\n$|\r$/, "");
}

function unquote(value: string): string {
  const v = value.trim();
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"'))
    return v.slice(1, -1).replace(/\\(["\\])/g, "$1");
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'"))
    return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

function inlineValues(raw: string): string[] {
  const value = raw.replace(/\s+#.*$/, "").trim();
  if (!value) return [];
  if (value.startsWith("[") && value.endsWith("]")) {
    return value.slice(1, -1).split(",").map(unquote).filter(Boolean);
  }
  return [unquote(value)];
}

function locate(body: string[]): Located[] {
  const properties: Located[] = [];
  let current: Located | null = null;
  body.forEach((raw, index) => {
    const line = stripEol(raw);
    const match = keyLine.exec(line);
    if (match?.[1]) {
      current = {
        key: unquote(match[1]),
        values: inlineValues(match[2] ?? ""),
        start: index,
        end: index + 1,
      };
      properties.push(current);
      return;
    }
    if (current && continuation.test(line)) {
      current.end = index + 1;
      const item = /^\s*-[ \t]*(.*)$/.exec(line);
      const text = item ? (item[1] ?? "") : line.trim();
      if (text && !text.startsWith("#")) current.values.push(item ? unquote(text) : text);
      return;
    }
    current = null;
  });
  return properties;
}

export function readProperties(block: string | null): Property[] {
  if (!block) return [];
  return locate(split(block).body).map(({ key, values }) => ({ key, values }));
}

/** Keys are lower case letters, digits, `_` and `-`; spaces become `-`. */
export function sanitizeKey(key: string): string {
  return key
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9_-]/g, "");
}

/** "a, b" and "[a, b]" are lists; anything else is one value. */
export function parseValueInput(input: string): string[] {
  const value = input.trim();
  if (value.startsWith("[") && value.endsWith("]"))
    return value.slice(1, -1).split(",").map(unquote).filter(Boolean);
  if (value.includes(","))
    return value
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean);
  return value ? [value] : [];
}

function quote(value: string): string {
  if (
    value !== "" &&
    value === value.trim() &&
    !/[:{}[\],&*#?|<>=!%@`"']/.test(value) &&
    !/^[-?]/.test(value)
  ) {
    return value;
  }
  return `"${value.replace(/[\\"]/g, "\\$&")}"`;
}

function propertyLines(key: string, values: string[], eol: string): string[] {
  if (values.length === 0) return [`${key}:${eol}`];
  if (values.length === 1) return [`${key}: ${quote(values[0] ?? "")}${eol}`];
  return [`${key}:${eol}`, ...values.map((value) => `  - ${quote(value)}${eol}`)];
}

/**
 * Set a property. `previousKey` is the key being edited (null when adding). Returns the new
 * block, or null when the key is empty after sanitising (nothing to do).
 */
export function setProperty(
  block: string | null,
  previousKey: string | null,
  keyInput: string,
  valueInput: string,
): string | null {
  const sanitized = sanitizeKey(keyInput);
  if (!sanitized) return null;
  const values = parseValueInput(valueInput);
  if (!block) return ["---\n", ...propertyLines(sanitized, values, "\n"), "---"].join("");
  const { open, body, close, eol } = split(block);
  const properties = locate(body);
  const editing = previousKey === null ? undefined : properties.find((p) => p.key === previousKey);
  // An edited key whose sanitised form did not change keeps the author's spelling.
  const key = editing && sanitizeKey(editing.key) === sanitized ? editing.key : sanitized;
  const target = editing ?? properties.find((p) => sanitizeKey(p.key) === sanitized);
  const lines = [...body];
  const replacement = propertyLines(key, values, eol);
  if (target) {
    lines.splice(target.start, target.end - target.start, ...replacement);
    const duplicate =
      editing && properties.find((p) => p !== editing && sanitizeKey(p.key) === sanitized);
    if (duplicate) {
      const shift = replacement.length - (target.end - target.start);
      const start = duplicate.start > target.start ? duplicate.start + shift : duplicate.start;
      lines.splice(start, duplicate.end - duplicate.start);
    }
  } else {
    lines.push(...replacement);
  }
  return open + lines.join("") + close;
}

/** Remove a property; removing the last one removes the whole block (null). */
export function removeProperty(block: string, key: string): string | null {
  const { open, body, close } = split(block);
  const properties = locate(body);
  const target = properties.find((p) => p.key === key);
  if (!target) return block;
  if (properties.length === 1) return null;
  const lines = [...body];
  lines.splice(target.start, target.end - target.start);
  return open + lines.join("") + close;
}
