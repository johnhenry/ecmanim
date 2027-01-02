// One list of undoable steps for everything in Studio that changes the picture: the editor and the correction
// panel (#158). Each step puts its own change back.

export type HistoryResult = { ok: true; ids: string[] } | { ok: false; reason: string };

export interface HistoryStep {
  label: string;
  /** When it says `ok: false`, the step stays where it is in the list. */
  undo(): HistoryResult;
  redo(): HistoryResult;
}

export interface EditHistory {
  /** Note a step that was just made. What was undone before it cannot be redone any more. */
  record(step: HistoryStep): void;
  undo(): HistoryResult;
  redo(): HistoryResult;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** The labels of the steps that are in effect, oldest first. */
  readonly labels: string[];
}

export function createEditHistory(): EditHistory {
  const done: HistoryStep[] = [], undone: HistoryStep[] = [];
  const move = (from: HistoryStep[], to: HistoryStep[], what: "undo" | "redo"): HistoryResult => {
    const step = from.at(-1);
    if (!step) return { ok: false, reason: `nothing to ${what}` };
    const result = step[what]();
    if (result.ok) to.push(from.pop()!);
    return result;
  };
  return {
    record(step) { done.push(step); undone.length = 0; },
    undo: () => move(done, undone, "undo"),
    redo: () => move(undone, done, "redo"),
    get canUndo() { return done.length > 0; },
    get canRedo() { return undone.length > 0; },
    get labels() { return done.map((s) => s.label); },
  };
}
