// The strip of steps below the player in Studio (#159): one button for each play() and wait(), with what was
// drawn again after the last save, and "stop after this step".

import type { Player, PlayerStep } from "../player.ts";

/** What {@link mountSteps} needs: a `<manim-player>`, or something like it. */
export interface StepsTarget {
  player: Player | null;
  addEventListener(type: string, listener: (event: any) => void): void;
  removeEventListener(type: string, listener: (event: any) => void): void;
  /** Record the scene again, with the values that it had. */
  rerender(props?: any): void;
}

export interface StepsOptions {
  /** The `<manim-player>`. */
  player: StepsTarget;
  /** Where the strip goes. */
  container: any;
  /** Default: the global `document`. */
  doc?: any;
  /** Whether a step comes from a typed line that is not in the file. */
  isTyped?(step: PlayerStep): boolean;
}

export interface StepsPanel {
  /** The step that was clicked last, or null. */
  readonly selected: PlayerStep | null;
  /** Select no step, or, after the next recording, the last one for which this is true. */
  select(step: null | ((step: PlayerStep) => boolean)): void;
  /** Runs when another step is selected, and after each recording. */
  onSelect: (() => void) | null;
  /** Show the steps of the last recording. Runs by itself after each one. */
  refresh(): void;
  dispose(): void;
}

const STYLE = `
.ecm-steps{display:flex;gap:4px;overflow-x:auto;padding:4px 0;max-width:96vw}
.ecm-steps button{flex:none;max-width:16em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left;font:12px system-ui;color:#cdd6f4;background:#1b2030;border:1px solid #394260;border-radius:4px;padding:4px 8px;cursor:pointer}
.ecm-steps button small{display:block;opacity:.75}
.ecm-steps button[data-state=drawn]{border-color:#e5c07b}
.ecm-steps button[data-state="left out"]{border-style:dashed;opacity:.6}
.ecm-steps button[data-typed]{border:1px dashed #e5c07b}
.ecm-steps button[aria-pressed=true]{outline:2px solid #89b4fa;outline-offset:-2px}
.ecm-steps button[aria-current]{background:#3b4a7a}
.ecm-steps-bar{display:flex;gap:12px;align-items:center;font:12px system-ui}
.ecm-steps-bar button{font:inherit}`;

const STATE = { drawn: "drawn in the last run", kept: "as before", "left out": "not drawn" };

/**
 * Show the steps of a scene below its player, and let it draw only what changed (`player.reuse`).
 * A click on a step goes to its start; on one that was left out, it is drawn. The left and right arrow keys go
 * from step to step.
 */
export function mountSteps({ player: target, container, isTyped, doc = (globalThis as any).document }: StepsOptions): StepsPanel {
  const make = (tag: string, props: Record<string, any> = {}): any => Object.assign(doc.createElement(tag), props);
  const style = make("style", { textContent: STYLE });
  const strip = make("div", { className: "ecm-steps" });
  strip.setAttribute("role", "group");
  strip.setAttribute("aria-label", "Steps of the scene");
  const back = make("button", { type: "button", textContent: "\u25C0 step" }), on = make("button", { type: "button", textContent: "step \u25B6" });
  const stop = make("input", { type: "checkbox" }), label = make("label"), stopText = make("span", { textContent: " stop after this step" });
  label.append(stop, stopText);
  const clock = make("span"), bar = make("div", { className: "ecm-steps-bar" });
  bar.append(back, on, label, clock);
  container.append(style, strip, bar);

  const buttons: any[] = [];
  let steps: PlayerStep[] = [], first = true, stay: number | null = null, shown = -1;
  let selected: number | null = null, selectNext: ((step: PlayerStep) => boolean) | null = null;

  const pick = (index: number | null): void => {
    selected = index;
    if (isTyped) buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(i === index)));
    panel.onSelect?.();
  };

  const follow = (): void => {
    const p = target.player;
    if (!p) return;
    clock.textContent = `${p.currentTime.toFixed(1)} / ${p.duration.toFixed(1)} s`;
    const now = p.stepContaining(p.currentFrame)?.index ?? steps.length - 1;
    if (now === shown) return;
    buttons[shown]?.removeAttribute("aria-current");
    shown = now;
    buttons[now]?.setAttribute("aria-current", "step");
    buttons[now]?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  };

  const again = (): void => {
    stay = target.player?.currentFrame ?? null;
    stop.checked = target.player?.stopAfterStep != null;
    target.rerender();
  };

  const refresh = (): void => {
    const p = target.player;
    if (!p) return;
    steps = p.stepList();
    buttons.length = 0;
    shown = -1;
    strip.replaceChildren(...steps.map((step) => {
      const b = make("button", { type: "button", title: `${step.index + 1}. ${step.name}: ${STATE[step.state]}` });
      b.dataset.state = step.state;
      if (step.checkpoints.length) b.append(make("small", { textContent: `\u2691 ${step.checkpoints.join(", ")}` }));
      b.append(step.name, make("small", { textContent: `${+step.seconds.toFixed(2)} s${step.state === "kept" ? "" : `, ${step.state}`}` }));
      if (isTyped?.(step)) { b.dataset.typed = ""; b.append(make("small", { textContent: "not in the file" })); }
      b.addEventListener("click", () => {
        pick(step.index);
        if (step.state !== "left out") { p.pause(); p.seek(step.startFrame); return; }
        p.stopAfterStep = step.index;
        again();
        stay = step.startFrame;
      });
      buttons.push(b);
      return b;
    }));
    stopText.textContent = p.stopAfterStep == null ? " stop after this step" : ` stop after step ${p.stopAfterStep + 1}`;
    stop.checked = p.stopAfterStep != null;
    follow();
    const next = selectNext ? [...steps].reverse().find(selectNext)?.index ?? null : selected;
    selectNext = null;
    pick(next !== null && next < steps.length ? next : null);
  };

  const onReady = (): void => {
    const p = target.player;
    if (!p) return;
    const back = stay;
    stay = null;
    refresh();
    if (back !== null) p.seek(back);
    else if (!first && p.firstChange !== null && p.firstChange < p.frameCount - 1) p.play();
    first = false;
  };
  const onStop = (): void => {
    const p = target.player;
    if (!p) return;
    p.stopAfterStep = stop.checked ? Math.max(0, shown) : null;
    again();
  };
  const onKey = (e: any): void => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    // The player has these keys itself, and a field needs them.
    if (e.target?.closest?.("manim-player, input, select, textarea, [contenteditable]")) return;
    if (e.key === "ArrowRight") on.click();
    else if (e.key === "ArrowLeft") back.click();
    else return;
    e.preventDefault();
  };
  const panel: StepsPanel = {
    get selected() { return selected === null ? null : steps[selected] ?? null; },
    select(step) { if (step) selectNext = step; else pick(null); },
    onSelect: null,
    refresh,
    dispose() {
      target.removeEventListener("ready", onReady);
      target.removeEventListener("frame", follow);
      doc.removeEventListener("keydown", onKey);
      if (target.player) { target.player.reuse = false; target.player.stopAfterStep = null; }
      for (const el of [style, strip, bar]) el.remove();
    },
  };
  back.addEventListener("click", () => { target.player?.pause(); target.player?.prevStep(); });
  on.addEventListener("click", () => { target.player?.pause(); target.player?.nextStep(); });
  stop.addEventListener("change", onStop);
  target.addEventListener("ready", onReady);
  target.addEventListener("frame", follow);
  doc.addEventListener("keydown", onKey);
  if (target.player) target.player.reuse = true;

  return panel;
}
