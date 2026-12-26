// Manim CE's TexTemplateLibrary and TexFontTemplates (utils/tex_templates.py):
// ready TexTemplates. The font templates come from
// http://jf.burnol.free.fr/showcase.html and need the fonts and packages they
// name. MathTex typesets with MathJax's own font, so they only show in
// `mathTexDvisvgm()` / `mathTex(tex, { renderer: "latex" })`.

import { TexTemplate } from "./tex_template.ts";

const AMS_PREAMBLE = "\n\\usepackage[english]{babel}\n\\usepackage{amsmath}\n\\usepackage{amssymb}\n";
const THREEB1B_PREAMBLE = "\n\\usepackage[english]{babel}\n\\usepackage[utf8]{inputenc}\n\\usepackage[T1]{fontenc}\n\\usepackage{lmodern}\n\\usepackage{amsmath}\n\\usepackage{amssymb}\n\\usepackage{dsfont}\n\\usepackage{setspace}\n\\usepackage{tipa}\n\\usepackage{relsize}\n\\usepackage{textcomp}\n\\usepackage{mathrsfs}\n\\usepackage{calligra}\n\\usepackage{wasysym}\n\\usepackage{ragged2e}\n\\usepackage{physics}\n\\usepackage{xcolor}\n\\usepackage{microtype}\n\\DisableLigatures{encoding = *, family = * }\n\\linespread{1}\n";

// Every read gives a new template: addToPreamble() on one must not reach the others.
function library<T extends object>(make: { [K in keyof T]: () => TexTemplate }): T {
  const out = {};
  for (const name of Object.keys(make) as (keyof T)[]) Object.defineProperty(out, name, { enumerable: true, get: make[name] });
  return Object.freeze(out) as T;
}

/** The templates of {@link TexTemplateLibrary}. */
export interface TexTemplates {
  /** The preamble 3Blue1Brown uses (CE `TexTemplateLibrary.default`). Not what `new TexTemplate()` gives. */
  readonly default: TexTemplate;
  /** The same as `default`. */
  readonly threeb1b: TexTemplate;
  /** `threeb1b` for Chinese text, compiled with xelatex. */
  readonly ctex: TexTemplate;
  /** Only babel, amsmath and amssymb. */
  readonly simple: TexTemplate;
}

/** Manim CE's `TexTemplateLibrary`. Every read gives a new {@link TexTemplate}. */
export const TexTemplateLibrary: TexTemplates = /* @__PURE__ */ library<TexTemplates>({
  default: () => new TexTemplate({ preamble: THREEB1B_PREAMBLE }),
  threeb1b: () => new TexTemplate({ preamble: THREEB1B_PREAMBLE }),
  ctex: () => new TexTemplate({
    texCompiler: "xelatex",
    outputFormat: ".xdv",
    preamble: THREEB1B_PREAMBLE.replace("\\DisableLigatures{encoding = *, family = * }", "\\usepackage[UTF8]{ctex}"),
  }),
  simple: () => new TexTemplate({ preamble: AMS_PREAMBLE }),
});

/** The templates of {@link TexFontTemplates}. */
export interface TexFonts {
  /** American Typewriter */
  readonly americanTypewriter: TexTemplate;
  /** Antykwa Półtawskiego (TX Fonts for Greek and math symbols) */
  readonly antykwa: TexTemplate;
  /** Apple Chancery */
  readonly appleChancery: TexTemplate;
  /** Auriocus Kalligraphicus (Symbol Greek) */
  readonly auriocusKalligraphicus: TexTemplate;
  /** Baskervald ADF with Fourier */
  readonly baskervaldAdfFourier: TexTemplate;
  /** Baskerville (Italic) */
  readonly baskervilleIt: TexTemplate;
  /** Biolinum */
  readonly biolinum: TexTemplate;
  /** BrushScriptX-Italic (PX math and Greek) */
  readonly brushscriptx: TexTemplate;
  /** Chalkboard SE */
  readonly chalkboardSe: TexTemplate;
  /** Chalkduster */
  readonly chalkduster: TexTemplate;
  /** Comfortaa */
  readonly comfortaa: TexTemplate;
  /** Comic Sans MS */
  readonly comicSans: TexTemplate;
  /** Droid Sans */
  readonly droidSans: TexTemplate;
  /** Droid Sans (Italic) */
  readonly droidSansIt: TexTemplate;
  /** Droid Serif */
  readonly droidSerif: TexTemplate;
  /** Droid Serif (PX math symbols) (Italic) */
  readonly droidSerifPxIt: TexTemplate;
  /** ECF Augie (Euler Greek) */
  readonly ecfAugie: TexTemplate;
  /** ECF JD (with TX fonts) */
  readonly ecfJd: TexTemplate;
  /** ECF Skeetch (CM Greek) */
  readonly ecfSkeetch: TexTemplate;
  /** ECF Tall Paul (with Symbol font) */
  readonly ecfTallPaul: TexTemplate;
  /** ECF Webster (with TX fonts) */
  readonly ecfWebster: TexTemplate;
  /** Electrum ADF (CM Greek) */
  readonly electrumAdf: TexTemplate;
  /** Epigrafica */
  readonly epigrafica: TexTemplate;
  /** Fourier Utopia (Fourier upright Greek) */
  readonly fourierUtopia: TexTemplate;
  /** French Cursive (Euler Greek) */
  readonly frenchCursive: TexTemplate;
  /** GFS Bodoni */
  readonly gfsBodoni: TexTemplate;
  /** GFS Didot (Italic) */
  readonly gfsDidot: TexTemplate;
  /** GFS NeoHellenic */
  readonly gfsNeoHellenic: TexTemplate;
  /** GNU FreeSerif (and TX fonts symbols) */
  readonly gnuFreesansTx: TexTemplate;
  /** GNU FreeSerif and FreeSans */
  readonly gnuFreeserifFreesans: TexTemplate;
  /** Helvetica with Fourier (Italic) */
  readonly helveticaFourierIt: TexTemplate;
  /** Latin Modern Typewriter Proportional (CM Greek) (Italic) */
  readonly latinModernTwIt: TexTemplate;
  /** Latin Modern Typewriter Proportional */
  readonly latinModernTw: TexTemplate;
  /** Libertine */
  readonly libertine: TexTemplate;
  /** Libris ADF with Fourier */
  readonly librisAdfFourier: TexTemplate;
  /** Minion Pro and Myriad Pro (and TX fonts symbols) */
  readonly minionProMyriadPro: TexTemplate;
  /** Minion Pro (and TX fonts symbols) */
  readonly minionProTx: TexTemplate;
  /** New Century Schoolbook (Symbol Greek) */
  readonly newCenturySchoolbook: TexTemplate;
  /** New Century Schoolbook (Symbol Greek, PX math symbols) */
  readonly newCenturySchoolbookPx: TexTemplate;
  /** Noteworthy Light */
  readonly noteworthyLight: TexTemplate;
  /** Palatino (Symbol Greek) */
  readonly palatino: TexTemplate;
  /** Papyrus */
  readonly papyrus: TexTemplate;
  /** Romande ADF with Fourier (Italic) */
  readonly romandeAdfFourierIt: TexTemplate;
  /** SliTeX (Euler Greek) */
  readonly slitex: TexTemplate;
  /** Times with Fourier (Italic) */
  readonly timesFourierIt: TexTemplate;
  /** URW Avant Garde (Symbol Greek) */
  readonly urwAvantGarde: TexTemplate;
  /** URW Zapf Chancery (CM Greek) */
  readonly urwZapfChancery: TexTemplate;
  /** Venturis ADF with Fourier (Italic) */
  readonly venturisAdfFourierIt: TexTemplate;
  /** Verdana (Italic) */
  readonly verdanaIt: TexTemplate;
  /** Vollkorn with Fourier (Italic) */
  readonly vollkornFourierIt: TexTemplate;
  /** Vollkorn (TX fonts for Greek and math symbols) */
  readonly vollkorn: TexTemplate;
  /** Zapf Chancery */
  readonly zapfChancery: TexTemplate;
}

// [description, added to the preamble, after \begin{document}, compiler, output format]
type FontRow = [string, string, string?, string?, string?];
const FONTS: Record<keyof TexFonts, FontRow> = {
  americanTypewriter: ["American Typewriter", "\n\\usepackage[no-math]{fontspec}\n\\setmainfont[Mapping=tex-text]{American Typewriter}\n\\usepackage[defaultmathsizes]{mathastext}\n", "", "xelatex", ".xdv"],
  antykwa: ["Antykwa Półtawskiego (TX Fonts for Greek and math symbols)", "\n\\usepackage[OT4,OT1]{fontenc}\n\\usepackage{txfonts}\n\\usepackage[upright]{txgreeks}\n\\usepackage{antpolt}\n\\usepackage[defaultmathsizes,nolessnomore]{mathastext}\n"],
  appleChancery: ["Apple Chancery", "\n\\usepackage[no-math]{fontspec}\n\\setmainfont[Mapping=tex-text]{Apple Chancery}\n\\usepackage[defaultmathsizes]{mathastext}\n", "", "xelatex", ".xdv"],
  auriocusKalligraphicus: ["Auriocus Kalligraphicus (Symbol Greek)", "\n\\usepackage[T1]{fontenc}\n\\usepackage{aurical}\n\\renewcommand{\\rmdefault}{AuriocusKalligraphicus}\n\\usepackage[symbolgreek]{mathastext}\n"],
  baskervaldAdfFourier: ["Baskervald ADF with Fourier", "\n\\usepackage[upright]{fourier}\n\\usepackage{baskervald}\n\\usepackage[defaultmathsizes,noasterisk]{mathastext}\n"],
  baskervilleIt: ["Baskerville (Italic)", "\n\\usepackage[no-math]{fontspec}\n\\setmainfont[Mapping=tex-text]{Baskerville}\n\\usepackage[defaultmathsizes,italic]{mathastext}\n", "", "xelatex", ".xdv"],
  biolinum: ["Biolinum", "\n\\usepackage[T1]{fontenc}\n\\usepackage{libertine}\n\\renewcommand{\\familydefault}{\\sfdefault}\n\\usepackage[greek=n,biolinum]{libgreek}\n\\usepackage[noasterisk,defaultmathsizes]{mathastext}\n"],
  brushscriptx: ["BrushScriptX-Italic (PX math and Greek)", "\n\\usepackage[T1]{fontenc}\n\\usepackage{pxfonts}\n%\\usepackage{pbsi}\n\\renewcommand{\\rmdefault}{pbsi}\n\\renewcommand{\\mddefault}{xl}\n\\renewcommand{\\bfdefault}{xl}\n\\usepackage[defaultmathsizes,noasterisk]{mathastext}\n", "\\boldmath\n", "xelatex", ".xdv"],
  chalkboardSe: ["Chalkboard SE", "\n\\usepackage[no-math]{fontspec}\n\\setmainfont[Mapping=tex-text]{Chalkboard SE}\n\\usepackage[defaultmathsizes]{mathastext}\n", "", "xelatex", ".xdv"],
  chalkduster: ["Chalkduster", "\n\\usepackage[no-math]{fontspec}\n\\setmainfont[Mapping=tex-text]{Chalkduster}\n\\usepackage[defaultmathsizes]{mathastext}\n", "", "lualatex", ".pdf"],
  comfortaa: ["Comfortaa", "\n\\usepackage[default]{comfortaa}\n\\usepackage[LGRgreek,defaultmathsizes,noasterisk]{mathastext}\n\\let\\varphi\\phi\n\\linespread{1.06}\n"],
  comicSans: ["Comic Sans MS", "\n\\usepackage[no-math]{fontspec}\n\\setmainfont[Mapping=tex-text]{Comic Sans MS}\n\\usepackage[defaultmathsizes]{mathastext}\n", "", "xelatex", ".xdv"],
  droidSans: ["Droid Sans", "\n\\usepackage[T1]{fontenc}\n\\usepackage[default]{droidsans}\n\\usepackage[LGRgreek]{mathastext}\n\\let\\varepsilon\\epsilon\n"],
  droidSansIt: ["Droid Sans (Italic)", "\n\\usepackage[T1]{fontenc}\n\\usepackage[default]{droidsans}\n\\usepackage[LGRgreek,defaultmathsizes,italic]{mathastext}\n\\let\\varphi\\phi\n"],
  droidSerif: ["Droid Serif", "\n\\usepackage[T1]{fontenc}\n\\usepackage[default]{droidserif}\n\\usepackage[LGRgreek]{mathastext}\n\\let\\varepsilon\\epsilon\n"],
  droidSerifPxIt: ["Droid Serif (PX math symbols) (Italic)", "\n\\usepackage[T1]{fontenc}\n\\usepackage{pxfonts}\n\\usepackage[default]{droidserif}\n\\usepackage[LGRgreek,defaultmathsizes,italic,basic]{mathastext}\n\\let\\varphi\\phi\n"],
  ecfAugie: ["ECF Augie (Euler Greek)", "\n\\renewcommand\\familydefault{fau} % emerald package\n\\usepackage[defaultmathsizes,eulergreek]{mathastext}\n"],
  ecfJd: ["ECF JD (with TX fonts)", "\n\\usepackage{txfonts}\n\\usepackage[upright]{txgreeks}\n\\renewcommand\\familydefault{fjd} % emerald package\n\\usepackage{mathastext}\n", "\\mathversion{bold}\n"],
  ecfSkeetch: ["ECF Skeetch (CM Greek)", "\n\\usepackage[T1]{fontenc}\n\\usepackage[T1]{fontenc}\n\\DeclareFontFamily{T1}{fsk}{}\n\\DeclareFontShape{T1}{fsk}{m}{n}{<->s*[1.315] fskmw8t}{}\n\\renewcommand\\rmdefault{fsk}\n\\usepackage[noendash,defaultmathsizes,nohbar,defaultimath]{mathastext}\n"],
  ecfTallPaul: ["ECF Tall Paul (with Symbol font)", "\n\\DeclareFontFamily{T1}{ftp}{}\n\\DeclareFontShape{T1}{ftp}{m}{n}{\n    <->s*[1.4] ftpmw8t\n}{} % increase size by factor 1.4\n\\renewcommand\\familydefault{ftp} % emerald package\n\\usepackage[symbol]{mathastext}\n\\let\\infty\\inftypsy\n"],
  ecfWebster: ["ECF Webster (with TX fonts)", "\n\\usepackage{txfonts}\n\\usepackage[upright]{txgreeks}\n\\renewcommand\\familydefault{fwb} % emerald package\n\\usepackage{mathastext}\n\\renewcommand{\\int}{\\intop\\limits}\n\\linespread{1.5}\n", "\n\\mathversion{bold}\n"],
  electrumAdf: ["Electrum ADF (CM Greek)", "\n\\usepackage[T1]{fontenc}\n\\usepackage[LGRgreek,basic,defaultmathsizes]{mathastext}\n\\usepackage[lf]{electrum}\n\\Mathastext\n\\let\\varphi\\phi\n"],
  epigrafica: ["Epigrafica", "\n\\usepackage[LGR,OT1]{fontenc}\n\\usepackage{epigrafica}\n\\usepackage[basic,LGRgreek,defaultmathsizes]{mathastext}\n\\let\\varphi\\phi\n\\linespread{1.2}\n"],
  fourierUtopia: ["Fourier Utopia (Fourier upright Greek)", "\n\\usepackage[T1]{fontenc}\n\\usepackage[upright]{fourier}\n\\usepackage{mathastext}\n"],
  frenchCursive: ["French Cursive (Euler Greek)", "\n\\usepackage[T1]{fontenc}\n\\usepackage[default]{frcursive}\n\\usepackage[eulergreek,noplusnominus,noequal,nohbar,%\nnolessnomore,noasterisk]{mathastext}\n"],
  gfsBodoni: ["GFS Bodoni", "\n\\usepackage[T1]{fontenc}\n\\renewcommand{\\rmdefault}{bodoni}\n\\usepackage[LGRgreek]{mathastext}\n\\let\\varphi\\phi\n\\linespread{1.06}\n"],
  gfsDidot: ["GFS Didot (Italic)", "\n\\usepackage[T1]{fontenc}\n\\renewcommand\\rmdefault{udidot}\n\\usepackage[LGRgreek,defaultmathsizes,italic]{mathastext}\n\\let\\varphi\\phi\n"],
  gfsNeoHellenic: ["GFS NeoHellenic", "\n\\usepackage[T1]{fontenc}\n\\renewcommand{\\rmdefault}{neohellenic}\n\\usepackage[LGRgreek]{mathastext}\n\\let\\varphi\\phi\n\\linespread{1.06}\n"],
  gnuFreesansTx: ["GNU FreeSerif (and TX fonts symbols)", "\n\\usepackage[no-math]{fontspec}\n\\usepackage{txfonts}  %\\let\\mathbb=\\varmathbb\n\\setmainfont[ExternalLocation,\n                Mapping=tex-text,\n                BoldFont=FreeSerifBold,\n                ItalicFont=FreeSerifItalic,\n                BoldItalicFont=FreeSerifBoldItalic]{FreeSerif}\n\\usepackage[defaultmathsizes]{mathastext}\n", "", "xelatex", ".pdf"],
  gnuFreeserifFreesans: ["GNU FreeSerif and FreeSans", "\n\\usepackage[no-math]{fontspec}\n\\setmainfont[ExternalLocation,\n                Mapping=tex-text,\n                BoldFont=FreeSerifBold,\n                ItalicFont=FreeSerifItalic,\n                BoldItalicFont=FreeSerifBoldItalic]{FreeSerif}\n\\setsansfont[ExternalLocation,\n                Mapping=tex-text,\n                BoldFont=FreeSansBold,\n                ItalicFont=FreeSansOblique,\n                BoldItalicFont=FreeSansBoldOblique,\n                Scale=MatchLowercase]{FreeSans}\n\\renewcommand{\\familydefault}{lmss}\n\\usepackage[LGRgreek,defaultmathsizes,noasterisk]{mathastext}\n\\renewcommand{\\familydefault}{\\sfdefault}\n\\Mathastext\n\\let\\varphi\\phi % no `var' phi in LGR encoding\n\\renewcommand{\\familydefault}{\\rmdefault}\n", "", "xelatex", ".xdv"],
  helveticaFourierIt: ["Helvetica with Fourier (Italic)", "\n\\usepackage[T1]{fontenc}\n\\usepackage[scaled]{helvet}\n\\usepackage{fourier}\n\\renewcommand{\\rmdefault}{phv}\n\\usepackage[italic,defaultmathsizes,noasterisk]{mathastext}\n"],
  latinModernTwIt: ["Latin Modern Typewriter Proportional (CM Greek) (Italic)", "\n\\usepackage[T1]{fontenc}\n\\usepackage[variablett,nomath]{lmodern}\n\\renewcommand{\\familydefault}{\\ttdefault}\n\\usepackage[frenchmath]{mathastext}\n\\linespread{1.08}\n"],
  latinModernTw: ["Latin Modern Typewriter Proportional", "\n\\usepackage[T1]{fontenc}\n\\usepackage[variablett]{lmodern}\n\\renewcommand{\\rmdefault}{\\ttdefault}\n\\usepackage[LGRgreek]{mathastext}\n\\MTgreekfont{lmtt} % no lgr lmvtt, so use lgr lmtt\n\\Mathastext\n\\let\\varepsilon\\epsilon % only \\varsigma in LGR\n"],
  libertine: ["Libertine", "\n\\usepackage[T1]{fontenc}\n\\usepackage{libertine}\n\\usepackage[greek=n]{libgreek}\n\\usepackage[noasterisk,defaultmathsizes]{mathastext}\n"],
  librisAdfFourier: ["Libris ADF with Fourier", "\n\\usepackage[T1]{fontenc}\n\\usepackage[upright]{fourier}\n\\usepackage{libris}\n\\renewcommand{\\familydefault}{\\sfdefault}\n\\usepackage[noasterisk]{mathastext}\n"],
  minionProMyriadPro: ["Minion Pro and Myriad Pro (and TX fonts symbols)", "\n\\usepackage{txfonts}\n\\usepackage[upright]{txgreeks}\n\\usepackage[no-math]{fontspec}\n\\setmainfont[Mapping=tex-text]{Minion Pro}\n\\setsansfont[Mapping=tex-text,Scale=MatchUppercase]{Myriad Pro}\n\\renewcommand\\familydefault\\sfdefault\n\\usepackage[defaultmathsizes]{mathastext}\n\\renewcommand\\familydefault\\rmdefault\n", "", "xelatex", ".xdv"],
  minionProTx: ["Minion Pro (and TX fonts symbols)", "\n\\usepackage{txfonts}\n\\usepackage[no-math]{fontspec}\n\\setmainfont[Mapping=tex-text]{Minion Pro}\n\\usepackage[defaultmathsizes]{mathastext}\n", "", "xelatex", ".xdv"],
  newCenturySchoolbook: ["New Century Schoolbook (Symbol Greek)", "\n\\usepackage[T1]{fontenc}\n\\usepackage{newcent}\n\\usepackage[symbolgreek]{mathastext}\n\\linespread{1.1}\n"],
  newCenturySchoolbookPx: ["New Century Schoolbook (Symbol Greek, PX math symbols)", "\n\\usepackage[T1]{fontenc}\n\\usepackage{pxfonts}\n\\usepackage{newcent}\n\\usepackage[symbolgreek,defaultmathsizes]{mathastext}\n\\linespread{1.06}\n"],
  noteworthyLight: ["Noteworthy Light", "\n\\usepackage[no-math]{fontspec}\n\\setmainfont[Mapping=tex-text]{Noteworthy Light}\n\\usepackage[defaultmathsizes]{mathastext}\n"],
  palatino: ["Palatino (Symbol Greek)", "\n\\usepackage[T1]{fontenc}\n\\usepackage{palatino}\n\\usepackage[symbolmax,defaultmathsizes]{mathastext}\n"],
  papyrus: ["Papyrus", "\n\\usepackage[no-math]{fontspec}\n\\setmainfont[Mapping=tex-text]{Papyrus}\n\\usepackage[defaultmathsizes]{mathastext}\n", "", "xelatex", ".xdv"],
  romandeAdfFourierIt: ["Romande ADF with Fourier (Italic)", "\n\\usepackage[T1]{fontenc}\n\\usepackage{fourier}\n\\usepackage{romande}\n\\usepackage[italic,defaultmathsizes,noasterisk]{mathastext}\n\\renewcommand{\\itshape}{\\swashstyle}\n"],
  slitex: ["SliTeX (Euler Greek)", "\n\\usepackage[T1]{fontenc}\n\\usepackage{tpslifonts}\n\\usepackage[eulergreek,defaultmathsizes]{mathastext}\n\\MTEulerScale{1.06}\n\\linespread{1.2}\n"],
  timesFourierIt: ["Times with Fourier (Italic)", "\n\\usepackage{fourier}\n\\renewcommand{\\rmdefault}{ptm}\n\\usepackage[italic,defaultmathsizes,noasterisk]{mathastext}\n"],
  urwAvantGarde: ["URW Avant Garde (Symbol Greek)", "\n\\usepackage[T1]{fontenc}\n\\usepackage{avant}\n\\renewcommand{\\familydefault}{\\sfdefault}\n\\usepackage[symbolgreek,defaultmathsizes]{mathastext}\n"],
  urwZapfChancery: ["URW Zapf Chancery (CM Greek)", "\n\\usepackage[T1]{fontenc}\n\\DeclareFontFamily{T1}{pzc}{}\n\\DeclareFontShape{T1}{pzc}{mb}{it}{<->s*[1.2] pzcmi8t}{}\n\\DeclareFontShape{T1}{pzc}{m}{it}{<->ssub * pzc/mb/it}{}\n\\DeclareFontShape{T1}{pzc}{mb}{sl}{<->ssub * pzc/mb/it}{}\n\\DeclareFontShape{T1}{pzc}{m}{sl}{<->ssub * pzc/mb/sl}{}\n\\DeclareFontShape{T1}{pzc}{m}{n}{<->ssub * pzc/mb/it}{}\n\\usepackage{chancery}\n\\usepackage{mathastext}\n\\linespread{1.05}", "\n\\boldmath\n"],
  venturisAdfFourierIt: ["Venturis ADF with Fourier (Italic)", "\n\\usepackage{fourier}\n\\usepackage[lf]{venturis}\n\\usepackage[italic,defaultmathsizes,noasterisk]{mathastext}\n"],
  verdanaIt: ["Verdana (Italic)", "\n\\usepackage[no-math]{fontspec}\n\\setmainfont[Mapping=tex-text]{Verdana}\n\\usepackage[defaultmathsizes,italic]{mathastext}\n", "", "xelatex", ".xdv"],
  vollkornFourierIt: ["Vollkorn with Fourier (Italic)", "\n\\usepackage{fourier}\n\\usepackage{vollkorn}\n\\usepackage[italic,nohbar]{mathastext}\n"],
  vollkorn: ["Vollkorn (TX fonts for Greek and math symbols)", "\n\\usepackage[T1]{fontenc}\n\\usepackage{txfonts}\n\\usepackage[upright]{txgreeks}\n\\usepackage{vollkorn}\n\\usepackage[defaultmathsizes]{mathastext}\n"],
  zapfChancery: ["Zapf Chancery", "\n\\DeclareFontFamily{T1}{pzc}{}\n\\DeclareFontShape{T1}{pzc}{mb}{it}{<->s*[1.2] pzcmi8t}{}\n\\DeclareFontShape{T1}{pzc}{m}{it}{<->ssub * pzc/mb/it}{}\n\\usepackage{chancery} % = \\renewcommand{\\rmdefault}{pzc}\n\\renewcommand\\shapedefault\\itdefault\n\\renewcommand\\bfdefault\\mddefault\n\\usepackage[defaultmathsizes]{mathastext}\n\\linespread{1.05}\n"],
};

/**
 * Manim CE's `TexFontTemplates`: templates that typeset formulas in other
 * fonts, for the LaTeX renderer. The fonts must be installed. Every read gives
 * a new {@link TexTemplate}.
 */
export const TexFontTemplates: TexFonts = /* @__PURE__ */ library<TexFonts>(
  /* @__PURE__ */ Object.fromEntries(Object.entries(FONTS).map(([name, [description, preamble, postDocCommands, texCompiler, outputFormat]]) => [
    name,
    () => new TexTemplate({ description, preamble: AMS_PREAMBLE + "\n" + preamble, postDocCommands, texCompiler, outputFormat }),
  ])) as { [K in keyof TexFonts]: () => TexTemplate },
);
