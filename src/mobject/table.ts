// Table mobjects: a grid of entry mobjects with horizontal and vertical grid
// lines between cells, plus optional row/column labels. Ported from
// ManimCommunity's manim/mobject/table.py.

import { isNamed, numberOptions } from "../core/number_arg.ts";
import { VMobject, VGroup } from "./VMobject.ts";
import { Mobject, Group } from "./Mobject.ts";
import { Text } from "./text/Text.ts";
import { MathTex } from "./mathtex.ts";
import { DecimalNumber, Integer } from "./value_tracker.ts";
import { Line, Polygon } from "./geometry.ts";
import * as V from "../core/math/vector.ts";
import { _addEntryBackground } from "./entry_background.ts";
import { Create, Write, FadeIn } from "../animation/Animation.ts";
import type { Animation, AnimationConfig } from "../animation/Animation.ts";
import { AnimationGroup } from "../animation/composition.ts";
import type { ColorLike } from "../core/types.ts";

/** Configuration for the Table family of mobjects. */
export interface TableConfig {
  row_labels?: any[];
  col_labels?: any[];
  top_left_entry?: any;
  v_buff?: number;
  h_buff?: number;
  include_outer_lines?: boolean;
  add_background_rectangles_to_entries?: boolean;
  include_background_rectangle?: boolean;
  line_config?: Record<string, any>;
  element_to_mobject?: (element: any) => Mobject;
  element_to_mobject_config?: Record<string, any>;
  arrange_in_grid_config?: Record<string, any>;
  // camelCase spellings of the keys above; the snake_case one wins when both are given.
  rowLabels?: any[];
  colLabels?: any[];
  topLeftEntry?: any;
  vBuff?: number;
  hBuff?: number;
  includeOuterLines?: boolean;
  lineConfig?: Record<string, any>;
  elementToMobject?: (element: any) => Mobject;
  elementToMobjectConfig?: Record<string, any>;
  [key: string]: any;
}

const DEFAULT_V_BUFF = 0.8;
const DEFAULT_H_BUFF = 1.3;

function defaultElementToMobject(element: any, config: Record<string, any> = {}): Mobject {
  if (element instanceof Mobject) return element;
  return new Text(String(element), config);
}

/** An animation class (`Create`) or a function `(mobject, config) => animation`. */
export type TableAnimationFactory = (new (mobject: any, config?: any) => Animation) | ((mobject: any, config?: any) => Animation);

/** Options for {@link Table.create}. Keys not listed here are passed to every animation as its config (`runTime`, `rateFunc`, ...). */
export interface TableCreateOptions extends AnimationConfig {
  /** Lag ratio between the steps. Default 1: one after another. */
  lagRatio?: number;
  /** Animation for the grid lines. Default `Create`. */
  lineAnimation?: TableAnimationFactory;
  /** Animation for the row / column labels and the top-left entry. Default `Write`. */
  labelAnimation?: TableAnimationFactory;
  /** Animation for the body entries. Default `Create`. */
  elementAnimation?: TableAnimationFactory;
  /** Animation for anything else in the table: highlighted cells, entry backgrounds. Default `FadeIn`. */
  entryAnimation?: TableAnimationFactory;
  /** Set this z-index on the body entries first (CE's `create()` always sets 2). Default: leave it. */
  elementZIndex?: number;
}

function buildTableAnimation(factory: TableAnimationFactory, mobject: Mobject, config: AnimationConfig): Animation {
  const proto = (factory as any).prototype;
  if (proto && typeof proto.interpolate === "function") return new (factory as any)(mobject, config);
  return (factory as any)(mobject, config);
}

/**
 * The animation {@link Table.create} returns: an AnimationGroup over parts of
 * the table that introduces the table itself, so the scene ends up holding the
 * table (once) and not the temporary groups the steps animate.
 */
export class TableCreation extends AnimationGroup {
  table: Table;
  options: TableCreateOptions;

  constructor(table: Table, animations: Animation[], options: TableCreateOptions) {
    super(animations, { lagRatio: options.lagRatio ?? 1 });
    this.table = table;
    this.options = options;
  }

  getMobjectsToIntroduce(): Mobject[] {
    return [this.table];
  }

  getMobjectsToRemove(): Mobject[] {
    return [];
  }

  // A copy animates a copy of the table, built the same way.
  _copyWith(memo: Map<any, any>): this {
    const c = this.table.copy().create(this.options) as this;
    memo.set(this, c);
    return c;
  }
}

export class Table extends VGroup {
  mob_table: Mobject[][];
  elements: Mobject[];
  row_labels: Mobject[] | null;
  col_labels: Mobject[] | null;
  top_left_entry: Mobject | null;
  v_buff: number;
  h_buff: number;
  include_outer_lines: boolean;
  line_config: Record<string, any>;
  horizontal_lines: VGroup;
  vertical_lines: VGroup;
  private _entriesGroup!: VGroup;
  private _nRows: number;
  private _nCols: number;

  constructor(table: any[][], config: TableConfig = {}) {
    super();
    this.v_buff = config.v_buff ?? config.vBuff ?? DEFAULT_V_BUFF;
    this.h_buff = config.h_buff ?? config.hBuff ?? DEFAULT_H_BUFF;
    this.include_outer_lines = config.include_outer_lines ?? config.includeOuterLines ?? false;
    this.line_config = config.line_config ?? config.lineConfig ?? {};

    const toMob = config.element_to_mobject ?? config.elementToMobject ?? this.elementToMobject.bind(this);
    const elemConfig = config.element_to_mobject_config ?? config.elementToMobjectConfig ?? {};
    const rowLabels = config.row_labels ?? config.rowLabels;
    const colLabels = config.col_labels ?? config.colLabels;
    const topLeftEntry = config.top_left_entry !== undefined ? config.top_left_entry : config.topLeftEntry;

    // Assemble the full grid of raw values, prepending labels where given.
    const rawRows: any[][] = table.map((r) => [...r]);

    // Row labels prepend a leading column; col labels prepend a leading row.
    this.row_labels = rowLabels
      ? rowLabels.map((l) => (l instanceof Mobject ? l : toMob(l, elemConfig)))
      : null;
    this.col_labels = colLabels
      ? colLabels.map((l) => (l instanceof Mobject ? l : toMob(l, elemConfig)))
      : null;
    this.top_left_entry = null;

    // Build the mobject grid.
    const mobRows: Mobject[][] = rawRows.map((row) =>
      row.map((cell) => toMob(cell, elemConfig)),
    );

    // Prepend a column of row labels.
    if (this.row_labels) {
      for (let i = 0; i < mobRows.length; i++) {
        const label = this.row_labels[i] ?? new Text("");
        mobRows[i] = [label, ...mobRows[i]];
      }
    }

    // Prepend a row of column labels (with an optional top-left corner entry).
    if (this.col_labels) {
      const headerRow: Mobject[] = [...this.col_labels];
      if (this.row_labels) {
        const tl = topLeftEntry !== undefined
          ? (topLeftEntry instanceof Mobject
            ? topLeftEntry
            : toMob(topLeftEntry, elemConfig))
          : new Text("");
        this.top_left_entry = topLeftEntry !== undefined ? tl : null;
        headerRow.unshift(tl);
      }
      mobRows.unshift(headerRow);
    }

    this.mob_table = mobRows;
    this._nRows = mobRows.length;
    this._nCols = mobRows.length > 0 ? mobRows[0].length : 0;

    // Flatten and arrange into a grid.
    this.elements = [];
    for (const row of mobRows) for (const m of row) this.elements.push(m);

    const entriesGroup = new VGroup(...this.elements);
    if (this.elements.length > 0) {
      entriesGroup.arrangeInGrid({
        rows: this._nRows,
        cols: this._nCols,
        buff: [this.h_buff, this.v_buff],
        uniformCells: true,
      });
    }
    this._entriesGroup = entriesGroup;
    this.add(entriesGroup);

    // Build the grid lines.
    this.horizontal_lines = new VGroup();
    this.vertical_lines = new VGroup();
    this.addGridLines();
    this.center();
  }

  // Subclasses override this to choose the entry mobject type.
  protected elementToMobject(element: any, config: Record<string, any> = {}): Mobject {
    return defaultElementToMobject(element, config);
  }

  // Build horizontal and vertical Line mobjects separating the cells.
  addGridLines(): this {
    const bbox = this._entriesGroup.getBoundingBox();
    const [minX, minY] = bbox.min;
    const [maxX, maxY] = bbox.max;
    const padX = this.h_buff / 2;
    const padY = this.v_buff / 2;
    const left = minX - padX;
    const right = maxX + padX;
    const top = maxY + padY;
    const bottom = minY - padY;

    // Compute the y-coordinate boundaries between rows and x between columns
    // using the cell centers of the first column / first row.
    const rowCenters: number[] = [];
    for (let i = 0; i < this._nRows; i++) {
      rowCenters.push(this.mob_table[i][0].getCenter()[1]);
    }
    const colCenters: number[] = [];
    for (let j = 0; j < this._nCols; j++) {
      colCenters.push(this.mob_table[0][j].getCenter()[0]);
    }

    const startI = this.include_outer_lines ? 0 : 1;
    const endI = this.include_outer_lines ? this._nRows : this._nRows - 1;

    // Horizontal lines between adjacent rows (and optionally the outer edges).
    for (let i = startI; i <= endI; i++) {
      let y: number;
      if (i === 0) y = top;
      else if (i === this._nRows) y = bottom;
      else y = (rowCenters[i - 1] + rowCenters[i]) / 2;
      this.horizontal_lines.add(
        new Line([left, y, 0], [right, y, 0], this.line_config),
      );
    }

    // Vertical lines between adjacent columns (and optionally the outer edges).
    for (let j = startI; j <= endI && j <= this._nCols; j++) {
      if (j > this._nCols) break;
      let x: number;
      if (j === 0) x = left;
      else if (j === this._nCols) x = right;
      else x = (colCenters[j - 1] + colCenters[j]) / 2;
      this.vertical_lines.add(
        new Line([x, top, 0], [x, bottom, 0], this.line_config),
      );
    }

    this.add(this.horizontal_lines, this.vertical_lines);
    return this;
  }

  // --- accessors ----------------------------------------------------------
  getRows(): VGroup {
    const rows = new VGroup();
    for (const row of this.mob_table) rows.add(new VGroup(...row));
    return rows;
  }

  getColumns(): VGroup {
    const cols = new VGroup();
    for (let j = 0; j < this._nCols; j++) {
      const colMobs: Mobject[] = [];
      for (let i = 0; i < this._nRows; i++) colMobs.push(this.mob_table[i][j]);
      cols.add(new VGroup(...colMobs));
    }
    return cols;
  }

  // Flat VGroup of all entries (excludes labels only if you slice; here all).
  getEntries(): VGroup {
    return new VGroup(...this.elements);
  }

  /** CE `set_row_colors(*colors)`: colour row `i` (labels included) with `colors[i]`; extras are ignored. */
  setRowColors(...colors: any[]): this {
    for (let i = 0; i < this._nRows && i < colors.length; i++) {
      for (const mob of this.mob_table[i]) mob.setColor(colors[i]);
    }
    return this;
  }

  /** CE `set_column_colors(*colors)`: colour column `j` (labels included) with `colors[j]`; extras are ignored. */
  setColumnColors(...colors: any[]): this {
    for (let j = 0; j < this._nCols && j < colors.length; j++) {
      for (let i = 0; i < this._nRows; i++) this.mob_table[i][j].setColor(colors[j]);
    }
    return this;
  }

  /** CE `get_labels()`: the top-left entry (if one was given), then the column labels, then the row labels. */
  getLabels(): VGroup {
    const labels = new VGroup();
    if (this.top_left_entry) labels.add(this.top_left_entry);
    for (const group of [this.col_labels, this.row_labels]) if (group) labels.add(...group);
    return labels;
  }

  /**
   * CE `get_entries_without_labels(pos=None)`: the body entries in row-major
   * order, without row labels, column labels or the top-left entry. With
   * `pos = [row, col]` (1-based, counted within the body) it returns that entry.
   */
  getEntriesWithoutLabels(): VGroup;
  getEntriesWithoutLabels(pos: [number, number]): Mobject;
  getEntriesWithoutLabels(pos?: [number, number]): VGroup | Mobject {
    const r0 = this.col_labels ? 1 : 0;
    const c0 = this.row_labels ? 1 : 0;
    const body = this.mob_table.slice(r0).map((row) => row.slice(c0));
    if (pos) {
      const entry = body[pos[0] - 1]?.[pos[1] - 1];
      if (!entry) throw new RangeError(`Table.getEntriesWithoutLabels([${pos}]): the body is ${body.length} x ${body[0]?.length ?? 0}`);
      return entry;
    }
    return new VGroup(...body.flat());
  }

  getHorizontalLines(): VGroup {
    return this.horizontal_lines;
  }

  getVerticalLines(): VGroup {
    return this.vertical_lines;
  }

  // 1-indexed cell access matching manim's get_cell / get_entries semantics.
  getCellByIndices(pos: [number, number]): Mobject {
    const [i, j] = pos;
    return this.mob_table[i - 1][j - 1];
  }

  getRowLabels(): VGroup {
    return new VGroup(...(this.row_labels ?? []));
  }

  getColLabels(): VGroup {
    return new VGroup(...(this.col_labels ?? []));
  }

  // A Polygon outlining a cell (1-indexed), used for highlighting.
  getCell(pos: [number, number], buff = 0): Polygon {
    const [i, j] = pos;
    const mob = this.mob_table[i - 1][j - 1];
    const bbox = mob.getBoundingBox();
    const hb = this.h_buff / 2 - buff;
    const vb = this.v_buff / 2 - buff;
    const corners = [
      [bbox.min[0] - hb, bbox.max[1] + vb, 0],
      [bbox.max[0] + hb, bbox.max[1] + vb, 0],
      [bbox.max[0] + hb, bbox.min[1] - vb, 0],
      [bbox.min[0] - hb, bbox.min[1] - vb, 0],
    ];
    return new Polygon(corners);
  }

  /**
   * CE `get_highlighted_cell(pos, color)`: the filled highlight polygon for a
   * cell (1-indexed, labels counted), not added to the table. It is what
   * {@link addHighlightedCell} adds.
   */
  getHighlightedCell(pos: [number, number], color: any = "#FFFF00", opacity = 0.5): Polygon {
    const cell = this.getCell(pos);
    cell.setFill(color, opacity);
    cell.setStroke(color, 0, 0);
    return cell;
  }

  // Add a filled highlight polygon behind a given cell.
  addHighlightedCell(pos: [number, number], color: any = "#FFFF00", opacity = 0.5): Polygon {
    const cell = this.getHighlightedCell(pos, color, opacity);
    this.addToBack(cell);
    return cell;
  }

  /**
   * CE `add_background_to_entries(color=BLACK)`: put a `BackgroundRectangle`
   * (opacity 0.75) behind every entry, labels included. Each is kept as the
   * entry's `backgroundRectangle`. For a vector entry (the default `MathTex`
   * of a `MathTable`, vector `Text`) the rectangle is the entry's first
   * submobject, as in CE; for an entry that draws itself (raster text, a
   * shape) it is added to the back of the table.
   */
  addBackgroundToEntries(color: ColorLike = "#000000", opacity = 0.75): this {
    for (const entry of [...this.elements].reverse()) _addEntryBackground(this, entry, { color, fillOpacity: opacity });
    return this;
  }

  /**
   * As `VGroup.scale`. `h_buff` and `v_buff` are scaled too, as in CE, so
   * {@link getCell} and the highlights still match the grid. With
   * `scaleStroke: true` the grid lines' stroke widths are scaled by the same
   * factor (CE `Table.scale(scale_stroke=True)`).
   */
  scale(
    factor: number | { scaleFactor: number; aboutPoint?: number[]; scaleStroke?: boolean },
    opts: { aboutPoint?: number[]; scaleStroke?: boolean } = {},
  ): this {
    if (isNamed(factor) && factor.scaleFactor !== undefined) return this.scale(factor.scaleFactor, { ...factor, ...opts });
    super.scale(factor, opts);
    // The base class also takes one factor per axis (`replace(other, { stretch: true })` passes one).
    const [kx = 1, ky = 1] = Array.isArray(factor) ? (factor as number[]) : [factor as number, factor as number];
    this.h_buff *= Math.abs(kx);
    this.v_buff *= Math.abs(ky);
    if (opts.scaleStroke) {
      const k = Math.abs(factor as number);
      for (const group of [this.horizontal_lines, this.vertical_lines]) {
        for (const line of (group?.getFamily() ?? []) as any[]) {
          if (line === group || typeof line.strokeWidth !== "number") continue;
          line.strokeWidth *= k;
          if (typeof line.backgroundStrokeWidth === "number") line.backgroundStrokeWidth *= k;
        }
      }
    }
    return this;
  }

  /** As `VGroup.interpolate`, and the cell padding goes with the grid, so {@link getCell} also fits after an animated scale. */
  interpolate(start: any, target: any, alpha: number): this {
    super.interpolate(start, target, alpha);
    if (start instanceof Table && target instanceof Table) {
      this.h_buff = start.h_buff + (target.h_buff - start.h_buff) * alpha;
      this.v_buff = start.v_buff + (target.v_buff - start.v_buff) * alpha;
    }
    return this;
  }

  /**
   * CE `Table.create()`: an animation that builds the table up: the grid
   * lines are drawn (`Create`), then the body entries (`Create`), then the
   * labels (`Write`), then anything else in the table such as highlighted
   * cells or entry backgrounds (`FadeIn`). `await scene.play(table.create())`.
   *
   * The table itself is what gets added to the scene, so it does not matter
   * whether it was added before, and `scene.remove(table)` removes all of it.
   * Other options (`runTime`, `rateFunc`, ...) go to every step. CE also sets
   * z-index 2 on the body entries; here that happens only with
   * `elementZIndex`.
   */
  create(options: TableCreateOptions = {}): TableCreation {
    const {
      lagRatio: _lagRatio, lineAnimation = Create, labelAnimation = Write, elementAnimation = Create,
      entryAnimation = FadeIn, elementZIndex, ...animConfig
    } = options;
    const body = this.getEntriesWithoutLabels();
    numberOptions("Table.create()", options, "elementZIndex");
    if (elementZIndex != null) body.setZIndex(elementZIndex);
    const animations: Animation[] = [
      buildTableAnimation(lineAnimation, new VGroup(this.vertical_lines, this.horizontal_lines), { ...animConfig }),
      buildTableAnimation(elementAnimation, body, { ...animConfig }),
    ];
    const labels = this.getLabels();
    if (labels.submobjects.length) animations.push(buildTableAnimation(labelAnimation, labels, { ...animConfig }));
    const builtIn = new Set<Mobject>([this._entriesGroup, this.horizontal_lines, this.vertical_lines]);
    for (const extra of this.submobjects) {
      if (!builtIn.has(extra)) animations.push(buildTableAnimation(entryAnimation, extra, { ...animConfig }));
    }
    return new TableCreation(this, animations, options);
  }
}

// Entries rendered as MathTex.
export class MathTable extends Table {
  protected elementToMobject(element: any, config: Record<string, any> = {}): Mobject {
    if (element instanceof Mobject) return element;
    return new MathTex(String(element), config);
  }
}

// Entries rendered as Integer.
export class IntegerTable extends Table {
  protected elementToMobject(element: any, config: Record<string, any> = {}): Mobject {
    if (element instanceof Mobject) return element;
    return new Integer(Number(element), config);
  }
}

// Entries rendered as DecimalNumber.
export class DecimalTable extends Table {
  protected elementToMobject(element: any, config: Record<string, any> = {}): Mobject {
    if (element instanceof Mobject) return element;
    return new DecimalNumber(Number(element), config);
  }
}

// Entries assumed to already be mobjects.
export class MobjectTable extends Table {
  protected elementToMobject(element: any): Mobject {
    if (element instanceof Mobject) return element;
    throw new Error("MobjectTable expects each entry to already be a Mobject.");
  }
}

void Group;
void VMobject;
