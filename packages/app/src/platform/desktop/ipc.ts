/**
 * Calls into the Tauri shell (apps/desktop/src-tauri/src/commands.rs). Documents and images
 * travel as raw bytes: NUL-terminated text fields first, then the content. `ipc_body.rs` reads
 * and writes the same layout.
 */
import { invoke } from "@tauri-apps/api/core";
import { type Doc, PlatformError, type PlatformErrorCode } from "../types.ts";

const ERROR_CODES: readonly PlatformErrorCode[] = [
  "not-found",
  "exists",
  "conflict",
  "invalid-path",
  "not-utf8",
  "too-large",
  "unsupported",
  "io",
];

const encoder = new TextEncoder();
// The BOM is part of the document: never strip it.
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

export async function call<T>(command: string, args?: Record<string, unknown> | Uint8Array) {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw toPlatformError(error);
  }
}

/** The shell rejects with `{ code, message }`; anything else is an IPC failure. */
export function toPlatformError(error: unknown): PlatformError {
  if (error instanceof PlatformError) return error;
  if (typeof error === "object" && error !== null) {
    const { code, message } = error as { code?: unknown; message?: unknown };
    if (ERROR_CODES.includes(code as PlatformErrorCode) && typeof message === "string") {
      return new PlatformError(code as PlatformErrorCode, message);
    }
  }
  return new PlatformError("io", typeof error === "string" ? error : String(error));
}

/** `fields`, each ended by NUL, then `content`. */
export function frame(fields: readonly string[], content: string | Uint8Array): Uint8Array {
  const head = encoder.encode(fields.map((field) => `${field}\0`).join(""));
  const body = typeof content === "string" ? encoder.encode(content) : content;
  const out = new Uint8Array(head.length + body.length);
  out.set(head);
  out.set(body, head.length);
  return out;
}

/** `read_doc`'s answer: the revision, a newline, then the exact bytes of the file. */
export function unframeDoc(path: string, body: ArrayBuffer): Doc {
  const bytes = new Uint8Array(body);
  const newline = bytes.indexOf(0x0a);
  if (newline < 0) throw new PlatformError("io", "The app sent a malformed document.");
  return {
    path,
    revision: decoder.decode(bytes.subarray(0, newline)),
    text: decoder.decode(bytes.subarray(newline + 1)),
  };
}
