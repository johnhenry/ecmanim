// The line below the steps in Studio to type code into (#159). A typed line runs after the selected step, or at the
// end, in a copy of the scene that Studio's server makes, and is not in the file until "Add to file".

import type { PlayerStep } from "../player.ts";
import type { StepsPanel, StepsTarget } from "./steps.ts";

interface Typed { id: number; text: string; error?: string; row?: number; from?: number; to?: number }
interface Answer { module: string; hash: string; undo: boolean; lines: Typed[]; note?: string }

export interface CodeFieldOptions {
  /** The `<manim-player>`. */
  player: StepsTarget;
  /** The strip of steps, which says after which step a line goes. */
  steps: StepsPanel;
  container: any;
  /** The key that Studio's server gave this page. */
  key: string;
  /** Load the scene from this address. */
  show(module: string): Promise<void>;
  /** Default: the global `document`. */
  doc?: any;
}

export interface CodeField {
  /** Load the scene as it is in the file now, with the typed lines. */
  open(): Promise<void>;
  /** For the strip: whether a step comes from a typed line. */
  isTyped(step: PlayerStep): boolean;
}

const STYLE = `
.ecm-code{display:flex;flex-direction:column;gap:6px;max-width:96vw;font:12px system-ui}
.ecm-code form{display:flex;gap:6px;align-items:center}
.ecm-code input{flex:1;min-width:20em;font:13px ui-monospace,monospace;color:#cdd6f4;background:#11151f;border:1px solid #394260;border-radius:4px;padding:5px 8px}
.ecm-code ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}
.ecm-code li{border:1px dashed #e5c07b;border-radius:4px;padding:4px 8px;display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.ecm-code li code{flex:1;white-space:pre-wrap;overflow-wrap:anywhere}
.ecm-code [role=alert]{color:#ff8f8f}
.ecm-code [data-place]{flex-basis:100%;display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.ecm-code button{font:inherit}`;

export function mountCodeField({ player, steps, container, key, show, doc = (globalThis as any).document }: CodeFieldOptions): CodeField {
  const make = (tag: string, props: Record<string, any> = {}, ...children: any[]): any => {
    const el = Object.assign(doc.createElement(tag), props);
    el.append(...children);
    return el;
  };
  const field = make("input", { type: "text", spellcheck: false, autocomplete: "off", placeholder: "await this.play(new Indicate(circle))" });
  field.setAttribute("aria-label", "A line of code");
  const where = make("span"), toEnd = make("button", { type: "button", textContent: "at the end instead" });
  const form = make("form", {}, field, make("button", { type: "submit", textContent: "Run" }), where, toEnd);
  const message = make("div"), list = make("ul"), undo = make("button", { type: "button", textContent: "Undo \u201CAdd to file\u201D" });
  message.setAttribute("role", "alert");
  const hint = make("small", { textContent: "Typed lines are not in the file, and are gone when you close or reload this page. If a line never ends and the page does not answer, close the tab and open Studio again." });
  const box = make("div", { className: "ecm-code" }, make("style", { textContent: STYLE }), form, message, list, undo, hint);
  container.append(box);

  let lines: Typed[] = [], shownHash = "", shownLines = "", busy = false;

  const send = async (action: string, body: object = {}): Promise<any> => {
    const res = await fetch("/__studio_code", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, key, action }) });
    const answer = await res.json();
    if (!res.ok) throw new Error(answer.error);
    return answer;
  };

  const lineOf = (at: { row: number; column: number } | undefined): Typed | undefined =>
    at && lines.find((l) => l.row === at.row && l.from !== undefined && at.column >= l.from && at.column <= l.to!);

  const say = (text = ""): void => { message.textContent = text; };
  /** One thing at a time; what goes wrong is said at the field. */
  const run = async (work: () => Promise<void>): Promise<void> => {
    if (busy) return;
    busy = true;
    say();
    try { await work(); } catch (e) { say((e as Error).message); } finally { busy = false; }
  };

  const follow = (): void => {
    const step = steps.selected, all = player.player?.stepList() ?? [];
    const times = step?.site ? all.filter((s) => s.site?.row === step.site!.row && s.site.column === step.site!.column).length : 1;
    where.textContent = step ? `after step ${step.index + 1}, ${step.name}${times > 1 ? ` (its line runs ${times} times, and so does yours when it is in the same { })` : ""}` : "at the end";
    toEnd.hidden = !step;
  };

  const draw = (): void => {
    list.replaceChildren(...lines.map((line) => {
      const item = make("li", {}, make("code", { textContent: line.text }), make("span", { textContent: line.error ? "not in the file, and not run" : `not in the file; runs after row ${line.row}` }));
      if (line.error) { const why = make("span", { textContent: line.error }); why.setAttribute("role", "alert"); item.append(why); }
      const button = (text: string, label: string, work: () => Promise<void>): any => {
        const b = make("button", { type: "button", textContent: text });
        b.setAttribute("aria-label", `${label}: ${line.text}`);
        b.addEventListener("click", () => run(work));
        item.append(b);
        return b;
      };
      button("Copy", "Copy", () => (globalThis as any).navigator.clipboard.writeText(line.text));
      if (!line.error) button("Add to file\u2026", "Add to file", async () => {
        const { row, before, hash, file } = await send("preview", { id: line.id });
        const write = make("button", { type: "button", textContent: `Write to ${file}` }), not = make("button", { type: "button", textContent: "Cancel" });
        const place = make("div", {}, `As row ${row} of ${file}, with`, make("code", { textContent: before.trim() }), "before it:", make("code", { textContent: line.text }), write, not);
        place.dataset.place = "";
        item.querySelector("[data-place]")?.remove();
        item.append(place);
        write.addEventListener("click", () => run(async () => take(await send("add", { id: line.id, hash }))));
        not.addEventListener("click", () => place.remove());
        write.focus();
      });
      button("\u00D7", "Remove", async () => take(await send("remove", { id: line.id })));
      return item;
    }));
    follow();
  };

  const take = async (answer: Answer): Promise<void> => {
    lines = answer.lines;
    undo.hidden = !answer.undo;
    draw();
    const now = JSON.stringify(lines);
    // Studio hears of its own "Add to file" as of every save.
    if (answer.hash === shownHash && now === shownLines) return;
    shownHash = answer.hash;
    shownLines = now;
    await show(answer.module);
    if (answer.note) say(answer.note);
  };

  form.addEventListener("submit", (e: any) => {
    e.preventDefault();
    void run(async () => {
      const all = player.player?.stepList() ?? [], step = steps.selected ?? all[all.length - 1];
      const answer: Answer = await send("run", { text: field.value, at: step?.site, end: !steps.selected });
      field.value = "";
      if (steps.selected) steps.select((s) => lineOf(s.site)?.id === answer.lines.at(-1)?.id);
      await take(answer);
    });
  });
  toEnd.addEventListener("click", () => steps.select(null));
  undo.addEventListener("click", () => run(async () => take(await send("undo"))));
  undo.hidden = true;
  steps.onSelect = follow;
  player.addEventListener("error", (e: any) => {
    const at = /:(\d+):(\d+)\)?\s*$/m.exec(String(e.detail?.error?.stack ?? "").split("\n").find((row) => row.includes("&copy=")) ?? "");
    const line = at && lineOf({ row: +at[1], column: +at[2] });
    if (line) { say(`${line.text}: ${e.detail.error.message}`); }
  });
  draw();

  return {
    // A save counts also while something else goes on.
    open: async () => { try { await take(await send("open")); } catch (e) { say((e as Error).message); } },
    isTyped: (step) => !!lineOf(step.site),
  };
}
