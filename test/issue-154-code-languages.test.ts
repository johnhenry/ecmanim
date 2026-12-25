// #154: Code colours json, bash, rust, c, cpp, go, java, sql, html, xml and css by their own
// syntax. js, ts, python and unknown names are split and coloured as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Code } from "../src/mobject/text/code.ts";
import { cssReader, markupReader } from "../src/mobject/text/code_markup.ts";

const KIND: Record<string, string> = { "#66d9ef": "k", "#e6db74": "s", "#75715e": "c", "#ae81ff": "n" };
/** Each line as its tokens: k<keyword>, s<string>, c<comment>, n<number>, plain text as it is. */
const show = (src: string, language?: string): string[] =>
  (new Code(src, { language, lineNumbers: false }) as any).codeLines.submobjects.map((line: any) =>
    line.submobjects.map((t: any) => {
      const kind = KIND[t.fillColor.toHex().toLowerCase()];
      return kind ? `${kind}<${t.text}>` : t.text;
    }).join("|"));

// Recorded from main before the change (9955d75).
const JS_SOURCE = "const s = 'a' + `b`; // hi\nlet n = 1.5 + $x; /* c */ # no\nfn mut'a";
const JS_TOKENS = [
  "k<const>| |s| |=| |s<'a'>| |+| |s<`b`>|;| |c<// hi>",
  "k<let>| |n| |=| |n<1.5>| |+| |$x|;| |/|*| |c| |*|/| |#| |no",
  "fn| |mut|s<'a>",
];

test("js and names without their own keyword set are unchanged", () => {
  for (const name of [undefined, "js", "JavaScript", "tsx", "kotlin", "text", "constructor2"]) {
    assert.deepEqual(show(JS_SOURCE, name), JS_TOKENS, String(name));
  }
});

test("ts and python are unchanged", () => {
  assert.deepEqual(show("interface A { readonly x: number } // y", "typescript"), [
    "k<interface>| |A| |{| |k<readonly>| |x|:| |number| |}| |c<// y>",
  ]);
  for (const name of ["python", "py"]) {
    assert.deepEqual(show("def f(x):  # hi\n    return None or 'a' + 0x1f // 2", name), [
      "k<def>| |f|(|x|)|:| | |c<# hi>",
      " | | | |k<return>| |k<None>| |k<or>| |s<'a'>| |+| |n<0>|x1f| |/|/| |n<2>",
    ]);
  }
});

const CASES: Array<[string, string, string[]]> = [
  ["json", '{"a": [true, -1.5e3, null]} // x', [
    '{|s<"a">|:| |[|k<true>|,| |-|n<1.5e3>|,| |k<null>|]|}| |/|/| |x',
  ]],
  ["bash", 'if [ "$#" -gt 1 ]; then # go\n  for f in ./do/*.txt; do echo ${f#a} $in; done\nfi', [
    'k<if>| |[| |s<"$#">| |-gt| |n<1>| |]|;| |k<then>| |c<# go>',
    " | |k<for>| |f| |k<in>| |./do/|*|.txt|;| |k<do>| |k<echo>| |${f#a}| |$in|;| |k<done>",
    "k<fi>",
  ]],
  ["rust", "fn f<'a>(x: &'a str) -> u8 { let c = 'x'; 1_000u8 } // hi\n/* a /* b */ c\nlet */ let r = r#\"a \"q\" b\"#;", [
    "k<fn>| |f|<|'a|>|(|x|:| |&|'a| |k<str>|)| |-|>| |k<u8>| |{| |k<let>| |c| |=| |s<'x'>|;| |n<1_000u8>| |}| |c<// hi>",
    "c</* a /* b */ c>",
    'c<let */>| |k<let>| |r| |=| |s<r#"a "q" b"#>|;',
  ]],
  ["c", "#include <stdio.h>\nint main(void) { char c = '\\n'; return 0x1F; } /* x */", [
    "k<#include>| |<|stdio|.|h|>",
    "k<int>| |main|(|k<void>|)| |{| |k<char>| |c| |=| |s<'\\n'>|;| |k<return>| |n<0x1F>|;| |}| |c</* x */>",
  ]],
  ["cpp", "template <class T> auto x = 1'000'000; // y\nauto s = R\"(a\nreturn)\"; return s;", [
    "k<template>| |<|k<class>| |T|>| |k<auto>| |x| |=| |n<1'000'000>|;| |c<// y>",
    'k<auto>| |s| |=| |s<R"(a>',
    's<return)">|;| |k<return>| |s|;',
  ]],
  ["go", "func main() { s := `a\nfunc` ; x := 'a' }", [
    "k<func>| |main|(|)| |{| |s| |:|=| |s<`a>",
    "s<func`>| |;| |x| |:|=| |s<'a'>| |}",
  ]],
  ["java", 'public class A { String s = """\n  return "x"\n  """; int n = 10L; }', [
    'k<public>| |k<class>| |A| |{| |String| |s| |=| |s<""">',
    ' | |s<return "x">',
    ' | |s<""">|;| |k<int>| |n| |=| |n<10L>|;| |}',
  ]],
  ["sql", "SELECT name, 'it''s' FROM users -- hi\nwhere id = 3;", [
    "k<SELECT>| |name|,| |s<'it'>|s<'s'>| |k<FROM>| |users| |c<-- hi>",
    "k<where>| |id| |=| |n<3>|;",
  ]],
  ["html", '<!DOCTYPE html>\n<!-- a\n b --><p class="x y" id=z hidden>if &amp; 1 < 2</p>\n<script async>\n  let a = "</p>"; // c\n</script><br/><a href="a\n>b">', [
    "<!|k<DOCTYPE>| |html|>",
    "c<<!-- a>",
    'c< b -->>|<|k<p>| |class|=|s<"x y">| |id|=|s<z>| |hidden|>|if| |n<&amp;>| |1| |<| |2|</|k<p>|>',
    "<|k<script>| |async|>",
    ' | |k<let>| |a| |=| |s<"</p>">|;| |c<// c>',
    '</|k<script>|>|<|k<br>|/>|<|k<a>| |href|=|s<"a>',
    's<>b">|>',
  ]],
  ["xml", '<?xml version="1.0"?><svg:g x=\'1\'><script>let</script><![CDATA[ a < b\n ]]>&#x3c;</svg:g>', [
    "<?|k<xml>| |version|=|s<\"1.0\">|?|>|<|k<svg:g>| |x|=|s<'1'>|>|<|k<script>|>|let|</|k<script>|>|s<<![CDATA[ a < b>",
    "s< ]]>>|n<&#x3c;>|</|k<svg:g>|>",
  ]],
  ["css", "@media (min-width: 40em) { /* a\n if */ a:hover, #b .c { color : #FFF; margin: -1.5rem auto !important }\n  p { &:hover { top: 0 } background: url(x;y.png) \"q\"; --my-x: 50% } }", [
    "k<@media>| |(|min-width|:| |n<40em>|)| |{| |c</* a>",
    "c< if */>| |a|:|hover|,| |#b| |.c| |{| |k<color>| |:| |n<#FFF>|;| |k<margin>|:| |n<-1.5rem>| |auto| |k<!important>| |}",
    " | |p| |{| |&|:|hover| |{| |k<top>|:| |n<0>| |}| |k<background>|:| |s<url(x;y.png)>| |s<\"q\">|;| |k<--my-x>|:| |n<50%>| |}| |}",
  ]],
];
for (const [language, source, tokens] of CASES) {
  test(`${language} has its own keywords, comments and strings`, () => {
    assert.deepEqual(show(source, language), tokens);
  });
}

test("aliases colour alike and leave Code.language as given", () => {
  const same: Array<[string, string]> = [["sh", "bash"], ["shell", "bash"], ["zsh", "bash"], ["rs", "rust"], ["C++", "cpp"], ["h", "c"], ["golang", "go"], ["htm", "html"], ["HTML", "html"], ["svg", "xml"]];
  for (const [alias, name] of same) {
    const source = CASES.find(([l]) => l === name)![1];
    assert.deepEqual(show(source, alias), show(source, name), alias);
  }
  assert.equal(new Code("ls", { language: "sh" }).language, "sh");
});

test("every character of the source is in exactly one token", () => {
  for (const [language, source] of CASES) {
    // Unterminated and stray marks, which must not lose text or hang either.
    for (const src of [source, "<a b='\n<!--\n--><style>/*\n</style", "a{b:'x\\\ny\nz:1", "<", "<script>\n`\n</SCRIPT >&", `"a\n'\\\n/* x\n\`r#"\n#$ \${`]) {
      const code: any = new Code(src, { language, lineNumbers: false });
      const text = code.codeLines.submobjects.map((l: any) => l.submobjects.map((t: any) => t.text).join("")).join("\n");
      assert.equal(text, src, language);
    }
  }
});

test("html: <style> is read as css, and a closed or closing tag starts nothing", () => {
  assert.deepEqual(show("<style>\np { top: 1px; }\n</style><script/>let", "html"), [
    "<|k<style>|>", "p| |{| |k<top>|:| |n<1px>|;| |}", "</|k<style>|>|<|k<script>|/>|let",
  ]);
  assert.deepEqual(show("</script>let", "html"), ["</|k<script>|>|let"]);
});

test("css: strings end with their line unless a backslash carries them on", () => {
  assert.deepEqual(show("a { content: 'x\nb: \"y\\\nz\" }", "css"), [
    "a| |{| |k<content>|:| |s<'x>", 'b|:| |s<"y\\>', 's<z">| |}',
  ]);
});

test("html: a value on the line after its =", () => {
  assert.deepEqual(show("<a href=\n  \"x>y\" b =\nz c=>d", "html"), [
    "<|k<a>| |href|=", ' | |s<"x>y">| |b| |=', "s<z>| |c|=|>|d",
  ]);
});

test("html: a script ends at its tag, also after letters that are longer in lower case", () => {
  assert.deepEqual(show("<script>'\u0130\u0130'</SCRIPT>let", "html"), ["<|k<script>|>|s<'\u0130\u0130'>|</|k<SCRIPT>|>|let"]);
});

test("css: words of digits and dashes, and long lines in linear time", () => {
  assert.deepEqual(show("a { b: 12_ 1-2 --- 3px }", "css"), ["a| |{| |k<b>|:| |12_| |1-2| |---| |n<3px>| |}"]);
  const n = 50_000;
  for (const line of ["1".repeat(n) + "_", "-".repeat(n), "a{" + "1 a:".repeat(n / 4) + "{", "{" + "a:".repeat(n / 2) + "{", "<style>" + "1".repeat(n) + "_"]) {
    for (const read of [cssReader(), markupReader()]) {
      const from = performance.now();
      assert.equal(read(line).map((t) => t.text).join(""), line);
      assert.ok(performance.now() - from < 1000, line.slice(0, 12));
    }
  }
});
