/** Helpers for workspace-relative POSIX paths. */

const MARKDOWN_EXTENSION = /\.(md|markdown)$/i;

export function isMarkdownPath(path: string): boolean {
  return MARKDOWN_EXTENSION.test(path);
}

export function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Parent folder, "" at the root. */
export function dirname(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

export function joinPath(folder: string, name: string): string {
  return folder ? `${folder}/${name}` : name;
}

export function withMarkdownExtension(name: string): string {
  return isMarkdownPath(name) ? name : `${name}.md`;
}

/** True when the file name before its extension is empty or only dots, as in `..md` from `.`. */
export function hasNoStem(path: string): boolean {
  return /^\.*$/.test(basename(path).replace(MARKDOWN_EXTENSION, ""));
}

/** True when `path` is `folder` itself or lies inside it. */
export function isWithin(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`);
}

/** Where `path` ends up when `from` (a file or a folder) is renamed to `to`. */
export function movedPath(path: string, from: string, to: string): string {
  return path === from ? to : `${to}${path.slice(from.length)}`;
}

/**
 * Checks a new name typed in the Rename dialog. Returns an error message, or null when valid.
 * Files must keep a markdown extension so they stay visible in the tree.
 */
export function renameError(name: string, isFile: boolean): string | null {
  if (!name || name.includes("/") || name.includes("\\")) {
    return "New name must not be empty or contain path separators.";
  }
  if (isFile && !isMarkdownPath(name)) {
    return "Markdown files must end with .md or .markdown.";
  }
  return null;
}
