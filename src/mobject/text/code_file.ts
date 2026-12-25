// The part of loadCode() that Node and the browser share.

import { Code, codeLanguageOf } from "./code.ts";
import type { CodeConfig } from "./code.ts";

/** A `Code` of a file's text, for `loadCode()`: line ends as `\n`, no empty last line, language from the name. */
export function codeFromFile(text: string, name: string, config: CodeConfig): Code {
  const source = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/\n$/, "");
  return new Code(source, { ...config, language: config.language ?? codeLanguageOf(name) });
}

/** Fetch a source file into a `Code`. An error response throws. `base` is what a relative `url` starts from. */
export async function codeFromUrl(url: string | URL, config: CodeConfig, base?: string): Promise<Code> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`loadCode: ${url} answered ${response.status}`);
  let name = String(url);
  try { name = new URL(url, base).pathname; } catch { /* a relative URL without a base: the name as it is */ }
  return codeFromFile(await response.text(), name, config);
}
