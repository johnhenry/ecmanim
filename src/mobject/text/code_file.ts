// The part of loadCode() that Node and the browser share.

import { Code, codeLanguageOf } from "./code.ts";
import type { CodeConfig } from "./code.ts";

/** A `Code` of a file's text, for `loadCode()`: line ends as `\n`, no empty last line, language from the name. */
export function codeFromFile(text: string, name: string, config: CodeConfig): Code {
  const source = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/\n$/, "");
  return new Code(source, { ...config, language: config.language ?? codeLanguageOf(name) });
}
