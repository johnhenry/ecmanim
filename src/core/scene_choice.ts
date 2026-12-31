/**
 * The scenes that an answer such as `1, 3`, `Intro` or `*` stands for, in the
 * order given, each once. Empty when a part of it is no number or name in `names`.
 */
export function parseChoice(answer: string, names: string[]): string[] {
  if (answer.trim() === "*") return [...names];
  const chosen = answer.split(",").map((part) => part.trim()).filter(Boolean)
    .map((part) => (names.includes(part) ? part : /^\d+$/.test(part) ? names[Number(part) - 1] : undefined));
  return chosen.includes(undefined) ? [] : [...new Set(chosen as string[])];
}
