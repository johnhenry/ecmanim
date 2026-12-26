// Scenes for reasoning about vectors and linear transformations. Mirrors
// ManimCommunity's manim/scene/vector_space_scene.py — VectorScene (a plane +
// helpers for adding/labeling vectors) and LinearTransformationScene (animates
// applying a matrix to a background NumberPlane, the basis vectors, and any
// tracked "transformable" mobjects).

import { Scene } from "./Scene.ts";
import type { SceneConfig } from "./Scene.ts";
import { NumberPlane, Axes } from "../mobject/coordinate_systems.ts";
import { Vector } from "../mobject/vectors.ts";
import { Arrow, Dot, Line, Rectangle } from "../mobject/geometry.ts";
import { Matrix } from "../mobject/matrix.ts";
import { VGroup } from "../mobject/VMobject.ts";
import { Mobject } from "../mobject/Mobject.ts";
import { Create, FadeOut, Transform, Write } from "../animation/Animation.ts";
import { AnimationGroup } from "../animation/composition.ts";
import { rushFrom, rushInto } from "../animation/rate_functions.ts";
import { ApplyMatrix, ApplyPointwiseFunction } from "../animation/transform_extra.ts";
import { MathTex, Tex } from "../mobject/mathtex.ts";
import * as V from "../core/math/vector.ts";
import { YELLOW, GREEN, RED, WHITE, BLACK } from "../core/color.ts";
import { FRAME_X_RADIUS, FRAME_Y_RADIUS } from "../core/constants.ts";

/** A vector as [x, y] or [x, y, z] world point. */
type VecArg = number[];

function toPoint(v: VecArg): number[] {
  return [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0];
}

/** Options for {@link VectorScene.getBasisVectors}; the rest goes to both `Vector`s. */
export interface BasisVectorsConfig {
  iHatColor?: any;
  jHatColor?: any;
  [key: string]: any;
}

/** Options for a naming label, as {@link VectorScene.getVectorLabel} takes them. */
export interface VectorLabelConfig {
  /** Put the label past the tip instead of beside the middle. Default false. */
  atTip?: boolean;
  /** The side of the vector, seen along it. Default "left". */
  direction?: "left" | "right" | (string & {});
  /** Turn the label with the vector. Default false: it stays upright. */
  rotate?: boolean;
  /** Colour of a label given as a string. Default the vector's. */
  color?: any;
  /** Default 0.8. */
  labelScaleFactor?: number;
}

export class VectorScene extends Scene {
  plane?: NumberPlane;
  axes?: Axes;

  constructor(config: SceneConfig = {}) {
    super(config);
  }

  /** Add and return a faint NumberPlane covering the frame. */
  addPlane(config: { [key: string]: any } = {}): NumberPlane {
    const plane = new NumberPlane(config);
    this.plane = plane;
    this.add(plane);
    return plane;
  }

  /** Add and return a pair of Axes. */
  addAxes(config: { [key: string]: any } = {}): Axes {
    const axes = new Axes(config);
    this.axes = axes;
    this.add(axes);
    return axes;
  }

  /**
   * Add an Arrow (Vector) from the origin to `vector`. Accepts a coordinate
   * array or an existing Arrow (returned as-is after being added).
   */
  addVector(vector: VecArg | Arrow, config: { color?: any; [key: string]: any } = {}): Arrow {
    let arrow: Arrow;
    if (vector instanceof Arrow) {
      arrow = vector;
    } else {
      arrow = new Vector(toPoint(vector), config);
      if (config.color) arrow.setColor(config.color);
    }
    this.add(arrow);
    return arrow;
  }

  /** Construct (without adding) a Vector arrow from the origin. */
  getVector(coords: VecArg, config: { [key: string]: any } = {}): Vector {
    return new Vector(toPoint(coords), config);
  }

  /** The [x, y] end coordinates of a vector arrow. */
  vectorToCoords(vector: Arrow): number[] {
    const end = vector.getEnd();
    return [end[0], end[1]];
  }

  /** A MathTex column-vector label for the given components. */
  getVectorLabel(coords: VecArg, config?: { [key: string]: any }): MathTex;
  /**
   * CE `get_vector_label(vector, label, ...)`: a name for a vector, beside its
   * middle or past its tip, on a background rectangle. A string is TeX; one
   * letter is set as a vector name. It is not added to the scene.
   */
  getVectorLabel(vector: Arrow, label: string | Mobject, config?: VectorLabelConfig): Mobject;
  getVectorLabel(coords: VecArg | Arrow, second: any = {}, third: VectorLabelConfig = {}): any {
    if (coords instanceof Arrow) return nameLabel(coords, second, third);
    const config: { [key: string]: any } = second;
    const x = Math.round((coords[0] ?? 0) * 100) / 100;
    const y = Math.round((coords[1] ?? 0) * 100) / 100;
    return new MathTex(`\\begin{bmatrix} ${x} \\\\ ${y} \\end{bmatrix}`, config);
  }

  /** CE `label_vector`: {@link getVectorLabel} for a vector and its name, added to the scene at once. */
  labelVector(vector: Arrow, label: string | Mobject, config: VectorLabelConfig = {}): Mobject {
    const mob = this.getVectorLabel(vector, label, config);
    this.add(mob);
    return mob;
  }

  /** CE `get_basis_vectors`: a group of the vectors (1, 0) and (0, 1), green and red. It is not added to the scene. */
  getBasisVectors(config: BasisVectorsConfig = {}): VGroup {
    const { iHatColor = GREEN, jHatColor = RED, ...rest } = config;
    return new VGroup(new Vector([1, 0, 0], { ...rest, color: iHatColor }), new Vector([0, 1, 0], { ...rest, color: jHatColor }));
  }

  /** {@link getBasisVectors}, added to the scene. */
  addBasisVectors(config: BasisVectorsConfig = {}): VGroup {
    const basis = this.getBasisVectors(config);
    this.add(basis);
    return basis;
  }

  /** CE `get_basis_vector_labels`: a group of the names of the two basis vectors, in their colours. It is not added to the scene. */
  getBasisVectorLabels(config: VectorLabelConfig & { iHatColor?: any; jHatColor?: any } = {}): VGroup {
    const { iHatColor, jHatColor, ...rest } = config;
    const names = ["\\hat{\\imath}", "\\hat{\\jmath}"];
    const labels = this.getBasisVectors({ iHatColor, jHatColor }).submobjects
      .map((v, i) => this.getVectorLabel(v as Arrow, names[i], { labelScaleFactor: 1, ...rest }));
    return new VGroup(...(labels as any[]));
  }

  /** CE `position_x_coordinate`: put a number beside the x part of `vector`, on the side away from it, in green. Returns it. */
  positionXCoordinate<T extends Mobject>(xCoord: T, xLine: Mobject, vector: VecArg): T {
    xCoord.nextTo(xLine, [0, -Math.sign(vector[1] ?? 0), 0]);
    (xCoord as any).setColor?.(GREEN);
    return xCoord;
  }

  /** CE `position_y_coordinate`: put a number beside the y part of `vector`, on the side away from the origin, in red. Returns it. */
  positionYCoordinate<T extends Mobject>(yCoord: T, yLine: Mobject, vector: VecArg): T {
    yCoord.nextTo(yLine, [Math.sign(vector[0] ?? 0), 0, 0]);
    (yCoord as any).setColor?.(RED);
    return yCoord;
  }

  /**
   * CE `write_vector_coordinates`: write the column of the coordinates of
   * `vector` beside its tip. `integerLabels` (default true) rounds them;
   * without it they have two decimals at most.
   */
  async writeVectorCoordinates(vector: Arrow, { integerLabels = true, color, scale = 0.8 }: { integerLabels?: boolean; color?: any; scale?: number } = {}): Promise<Matrix> {
    const end = vector.getEnd();
    const round = integerLabels ? Math.round : (x: number): number => Math.round(x * 100) / 100;
    const column = new Matrix([[round(end[0]) + 0], [round(end[1]) + 0]]);
    column.scale(scale);
    column.shift(V.sub(end, end[0] >= 0 ? V.add(column.getLeft(), [-0.25, 0, 0]) : V.add(column.getRight(), [0.25, 0, 0])));
    if (color != null) (column as any).setColor(color);
    await this.play(new Write(column));
    return column;
  }

  /**
   * CE `coords_to_vector`: write `vector` as a column at `coordsStart`, take
   * its numbers to the x and y parts, and draw the vector from them. With
   * `cleanUp` (default true) the scene is as before when it is over.
   */
  async coordsToVector(vector: VecArg, { coordsStart = [2, 2, 0], cleanUp = true }: { coordsStart?: number[]; cleanUp?: boolean } = {}): Promise<void> {
    const before = [...this.mobjects];
    const [x, y] = toPoint(vector);
    const column = new Matrix([[x], [y]]).shift(toPoint(coordsStart));
    const arrow = new Vector([x, y, 0]);
    const xLine = new Line([0, 0, 0], [x, 0, 0], { color: GREEN, strokeColor: GREEN });
    const yLine = new Line([x, 0, 0], [x, y, 0], { color: RED, strokeColor: RED });
    const [[xCoord], [yCoord]] = column.getMobMatrix();
    await this.play(new Write(column, { runTime: 1 }));
    await this.wait();
    await this.play(new Transform(xCoord, this.positionXCoordinate(xCoord.copy(), xLine, vector)));
    await this.play(new Create(xLine));
    await this.play(
      new Transform(yCoord, this.positionYCoordinate(yCoord.copy(), yLine, vector)),
      new FadeOut(column.getBrackets()),
    );
    column.remove(column.getBrackets());
    await this.play(new Create(yLine));
    await this.play(new Create(arrow));
    await this.wait();
    if (cleanUp) this.removeAllExcept(...before);
  }

  /**
   * CE `show_ghost_movement`: a grid of dots appears, moves by `vector` and is
   * gone again, as if the whole plane moved.
   */
  async showGhostMovement(vector: Arrow | VecArg): Promise<void> {
    const by = vector instanceof Arrow ? V.sub(vector.getEnd(), vector.getStart()) : toPoint(vector);
    const xMax = Math.trunc(FRAME_X_RADIUS + Math.abs(by[0])), yMax = Math.trunc(FRAME_Y_RADIUS + Math.abs(by[1]));
    const dots = new VGroup();
    for (let x = -xMax; x < xMax; x++) for (let y = -yMax; y < yMax; y++) dots.add(new Dot({ point: [x, y, 0], color: BLACK, fillOpacity: 0 }));
    const halfway = dots.copy().shift(V.scale(by, 0.5));
    for (const dot of halfway.submobjects as any[]) dot.setFill(WHITE, 1);
    await this.play(new Transform(dots, halfway, { rateFunc: rushInto }));
    await this.play(new Transform(dots, dots.copy().shift(V.scale(by, 0.5)).setFill(BLACK, 0), { rateFunc: rushFrom }));
    this.remove(dots);
  }

  /**
   * After CE `lock_in_faded_grid`: put a faded plane, with white faded axes, at
   * the very back, for a brighter one to move over it. CE draws it into the
   * background of the camera; here it is a mobject, which is returned.
   */
  lockInFadedGrid({ dimness = 0.7, axesDimness = 0.5 }: { dimness?: number; axesDimness?: number } = {}): NumberPlane {
    const plane = new NumberPlane();
    const axes = [plane.xAxis, plane.yAxis] as Mobject[];
    for (const part of plane.submobjects) if (!axes.includes(part)) part.fade(dimness);
    for (const axis of axes) { (axis as any).setColor(WHITE); axis.fade(axesDimness); }
    this.bringToBack(plane);
    return plane;
  }

  /** Add a vector plus a component label next to its tip. */
  writeVector(coords: VecArg, config: { color?: any; [key: string]: any } = {}): Arrow {
    const arrow = this.addVector(coords, config);
    const label = this.getVectorLabel(coords, config);
    label.nextTo(arrow, V.RIGHT, 0.2);
    this.add(label);
    return arrow;
  }
}

export interface LinearTransformationSceneConfig extends SceneConfig {
  /**
   * Show the still plane behind everything. Default true. With false,
   * `backgroundPlane` is still built, so its coordinate methods work, but it is
   * not in the scene.
   */
  includeBackgroundPlane?: boolean;
  /**
   * Show the plane the matrices transform. Default true. With false, `plane` is
   * still built, so its coordinate methods work, but it is neither in the scene
   * nor transformed.
   */
  includeForegroundPlane?: boolean;
  showBasisVectors?: boolean;
  /** Leave a faded copy of the vectors, labels and moving mobjects where they were at every transformation. Default false. */
  leaveGhostVectors?: boolean;
  iHatColor?: any;
  jHatColor?: any;
  backgroundPlaneConfig?: { [key: string]: any };
  foregroundPlaneConfig?: { [key: string]: any };
  [key: string]: any;
}

/** Options for {@link LinearTransformationScene.getUnitSquare}. */
export interface UnitSquareConfig {
  /** Default yellow. */
  color?: any;
  /** Opacity of the fill. Default 0.3. */
  opacity?: number;
  /** Default 3. */
  strokeWidth?: number;
}

/** Options for {@link LinearTransformationScene.addTransformableLabel}. */
export interface TransformableLabelConfig extends VectorLabelConfig {
  /** Default "L": the label "v" becomes "L(v)". */
  transformationName?: string;
  /** What the label becomes instead, as TeX. */
  newLabel?: string;
}

export class LinearTransformationScene extends VectorScene {
  showBasisVectors: boolean;
  iHatColor: any;
  jHatColor: any;
  backgroundPlane!: NumberPlane;
  // The transformable foreground plane (matched to `plane` on VectorScene).
  basisVectors: VGroup;
  iHat!: Vector;
  jHat!: Vector;
  // Every mobject that should follow the matrix transformation.
  transformableMobjects: Mobject[];
  /** What {@link addUnitSquare} added last. */
  square?: Rectangle;
  /** What {@link addTitle} added last. */
  title?: Mobject;
  leaveGhostVectors: boolean;
  /** One group per transformation; empty without `leaveGhostVectors`. */
  ghostVectors: VGroup;
  backgroundMobjects: Mobject[];
  /** Mobjects whose center follows the transformations, with what each one becomes. */
  private _moving: Array<{ mobject: Mobject; target: Mobject | null }>;
  private _labels: Array<{ label: Mobject; vector: Arrow; text: string; config: VectorLabelConfig }>;

  constructor(config: LinearTransformationSceneConfig = {}) {
    super(config);
    this.showBasisVectors = config.showBasisVectors ?? true;
    this.iHatColor = config.iHatColor ?? GREEN;
    this.jHatColor = config.jHatColor ?? RED;
    this.transformableMobjects = [];
    this.basisVectors = new VGroup();
    this.leaveGhostVectors = config.leaveGhostVectors ?? false;
    this.ghostVectors = new VGroup();
    this.backgroundMobjects = [];
    this._moving = [];
    this._labels = [];
    this.setupScene(config);
  }

  setupScene(config: LinearTransformationSceneConfig): void {
    const bgPlane = new NumberPlane(config.backgroundPlaneConfig ?? {});
    this.backgroundPlane = bgPlane;
    if (config.includeBackgroundPlane ?? true) this.add(bgPlane);

    const plane = new NumberPlane(config.foregroundPlaneConfig ?? { color: YELLOW });
    this.plane = plane;
    if (config.includeForegroundPlane ?? true) {
      this.addTransformableMobject(plane);
      this.add(plane);
    }

    if (this.showBasisVectors) this.addBasisVectors();
  }

  /** As on `VectorScene`, in the colours of this scene. */
  getBasisVectors(config: BasisVectorsConfig = {}): VGroup {
    const { iHatColor = this.iHatColor, jHatColor = this.jHatColor } = config;
    return super.getBasisVectors({ ...config, iHatColor, jHatColor });
  }

  /**
   * Add the basis vectors as `iHat` and `jHat`, to move with the matrices. For
   * a scene with `showBasisVectors: false`; where they are there already,
   * nothing changes. Returns `basisVectors`.
   */
  addBasisVectors(config: BasisVectorsConfig = {}): VGroup {
    if (this.basisVectors.submobjects.length > 0) return this.basisVectors;
    const [iHat, jHat] = this.getBasisVectors(config).submobjects as Vector[];
    this.iHat = iHat;
    this.jHat = jHat;
    this.basisVectors.add(iHat, jHat);
    this.addTransformableMobject(iHat, jHat);
    this.add(iHat, jHat);
    return this.basisVectors;
  }

  /** CE `get_unit_square`: the square on the two basis vectors, in the units of `plane`. It is not added to the scene. */
  getUnitSquare({ color = YELLOW, opacity = 0.3, strokeWidth = 3 }: UnitSquareConfig = {}): Rectangle {
    const plane = this.plane!;
    const origin = plane.coordsToPoint(0, 0), corner = plane.coordsToPoint(1, 1);
    const square = new Rectangle({
      width: corner[0] - origin[0], height: corner[1] - origin[1],
      strokeColor: color, strokeWidth, fillColor: color, fillOpacity: opacity,
    });
    return square.moveTo(V.midpoint(origin, corner));
  }

  /** CE `add_unit_square`: {@link getUnitSquare}, added under the vectors, to move with the matrices. Also in `square`. */
  addUnitSquare(config: UnitSquareConfig = {}): Rectangle {
    const square = this.getUnitSquare(config);
    this.square = square;
    this.addTransformableMobject(square);
    this._addBelow(square, (m) => m instanceof Arrow && this.transformableMobjects.includes(m));
    return square;
  }

  /** Add `mob` right below the lowest mobject for which `test` is true; what lies above that stays there. */
  private _addBelow(mob: Mobject, test: (m: Mobject) => boolean): void {
    const at = this.mobjects.findIndex(test);
    this.add(mob);
    if (at >= 0) this.mobjects.splice(at, 0, ...this.mobjects.splice(this.mobjects.indexOf(mob), 1));
  }

  /** CE `add_background_mobject`: add mobjects that stay where they are, below everything that is transformed. */
  addBackgroundMobject(...mobs: Mobject[]): this {
    for (const m of mobs) {
      if (this.backgroundMobjects.includes(m)) continue;
      this.backgroundMobjects.push(m);
      this._addBelow(m, (other) => this.transformableMobjects.includes(other));
    }
    return this;
  }

  /**
   * CE `add_moving_mobject`: add a mobject whose center is transformed while
   * its shape stays. With `target` it also becomes `target` on the way.
   */
  addMovingMobject(mobject: Mobject, target: Mobject | null = null): this {
    if (!this._moving.some((m) => m.mobject === mobject)) this._moving.push({ mobject, target });
    this.add(mobject);
    return this;
  }

  /**
   * CE `add_transformable_label`: {@link labelVector}, and at the next
   * transformation the label goes with the vector and becomes `L(label)`, or
   * `newLabel`. `transformationName` is the "L".
   */
  addTransformableLabel(
    vector: Arrow,
    label: string,
    { transformationName = "L", newLabel, ...config }: TransformableLabelConfig = {},
  ): Mobject {
    if (typeof label !== "string") throw new TypeError("addTransformableLabel: label must be a TeX string.");
    const mob = this.labelVector(vector, label, config);
    this._labels.push({ label: mob, vector, text: newLabel ?? `${transformationName}(${vectorName(label)})`, config });
    return mob;
  }

  /** CE `get_ghost_vectors`: the copies that `leaveGhostVectors` left, one group per transformation. */
  getGhostVectors(): VGroup {
    return this.ghostVectors;
  }

  /**
   * CE `get_piece_movement`: an animation that takes each mobject to its
   * `target` (see `generateTarget()`), leaving ghosts if `leaveGhostVectors` is
   * on. Mobjects without a target are left out.
   */
  getPieceMovement(pieces: Iterable<Mobject>): AnimationGroup {
    const moving = [...pieces].filter((m: any) => m.target);
    this._leaveGhosts(moving);
    return new AnimationGroup(moving.map((m: any) => new Transform(m, m.target)));
  }

  private _leaveGhosts(pieces: Mobject[]): void {
    if (!this.leaveGhostVectors || pieces.length === 0) return;
    const ghosts = new VGroup(...(pieces.map((m) => dimmed(m.copy(), 0.3)) as any[]));
    this.ghostVectors.add(ghosts);
    this._addBelow(ghosts, (m) => m instanceof Arrow && this.transformableMobjects.includes(m));
  }

  /** Labels and moving mobjects for a transformation by `fn`. Leaves the ghosts too. */
  private _followers(fn: (p: number[]) => number[], config: { [key: string]: any }): any[] {
    const labels = this._labels.map(({ label, vector, text, config: style }) => {
      const at = arrowBetween(vector, fn(vector.getStart()), fn(vector.getEnd()));
      return new Transform(label, this.getVectorLabel(at, text, style), config);
    });
    const moving = this._moving.map(({ mobject, target }) =>
      new Transform(mobject, (target ?? mobject).copy().moveTo(fn(mobject.getCenter())), config));
    this._leaveGhosts([
      ...this.transformableMobjects.filter((m) => m instanceof Arrow),
      ...this._labels.map((l) => l.label), ...this._moving.map((m) => m.mobject),
    ]);
    return [...labels, ...moving];
  }

  /**
   * CE `add_title`: a title at the top edge, on a background rectangle, above
   * everything else. A string is set with `Tex` and scaled by `scaleFactor`
   * (default 1.5). Also in `title`.
   */
  addTitle(title: string | Mobject, { scaleFactor = 1.5 }: { scaleFactor?: number } = {}): Mobject {
    const mob: Mobject = typeof title === "string" ? new Tex(title).scale(scaleFactor) : title;
    mob.toEdge(V.UP);
    mob.addBackgroundRectangle();
    this.addForegroundMobject(mob);
    this.title = mob;
    return mob;
  }

  /** Register a mobject so it follows subsequent matrix transformations. */
  addTransformableMobject(...mobs: Mobject[]): this {
    for (const m of mobs) {
      if (!this.transformableMobjects.includes(m)) this.transformableMobjects.push(m);
    }
    return this;
  }

  // Register a vector both in the scene and as a tracked/transformable mobject.
  addVector(vector: number[] | Arrow, config: { color?: any; [key: string]: any } = {}): Arrow {
    const arrow = super.addVector(vector, config);
    this.addTransformableMobject(arrow);
    return arrow;
  }

  /** A point-wise function that applies the 2x2 (or 3x3) matrix about origin. */
  getMatrixTransformation(matrix: number[][]): (p: number[]) => number[] {
    return (p: number[]) => applyMatrixToPoint(matrix, p);
  }

  // Build an AnimationGroup that transforms every tracked mobject by `matrix`.
  private buildMatrixAnimations(matrix: number[][], config: { [key: string]: any }): any[] {
    return this.transformableMobjects.map((m) => new ApplyMatrix(matrix, m, config));
  }

  /**
   * Animate applying a 2x2 (or larger) matrix to the tracked plane, basis
   * vectors, and vectors. Returns the array of animations it played, so callers
   * can inspect/await. `addedAnims` are played alongside.
   */
  async applyMatrix(
    matrix: number[][],
    { addedAnims = [], ...config }: { addedAnims?: any[]; [key: string]: any } = {},
  ): Promise<any[]> {
    const about = toPoint(config.aboutPoint ?? V.ORIGIN);
    const { aboutPoint: _, ...transformConfig } = config;
    const fn = (p: number[]): number[] => {
      const [x, y, z] = applyMatrixToPoint(matrix, V.sub(p, about));
      return V.add([x, y, matrix.length === 2 ? p[2] - about[2] : z], about);
    };
    const anims = [...this.buildMatrixAnimations(matrix, config), ...this._followers(fn, transformConfig), ...addedAnims];
    await this.play(...anims);
    return anims;
  }

  /**
   * Like applyMatrix but interprets the matrix rows as where the basis vectors
   * land (i.e. applies the transpose), matching manim's applyTransposedMatrix.
   */
  async applyTransposedMatrix(
    transposedMatrix: number[][],
    options: { addedAnims?: any[]; [key: string]: any } = {},
  ): Promise<any[]> {
    return this.applyMatrix(transpose(transposedMatrix), options);
  }

  /** CE `apply_inverse`: {@link applyMatrix} with the inverse of `matrix`, 2x2 or 3x3. Throws if it has none. */
  async applyInverse(matrix: number[][], options: { addedAnims?: any[]; [key: string]: any } = {}): Promise<any[]> {
    return this.applyMatrix(inverse(matrix), options);
  }

  /** CE `apply_inverse_transpose`: undoes {@link applyTransposedMatrix} of the same matrix. Throws if it has no inverse. */
  async applyInverseTranspose(
    transposedMatrix: number[][],
    options: { addedAnims?: any[]; [key: string]: any } = {},
  ): Promise<any[]> {
    return this.applyInverse(transpose(transposedMatrix), options);
  }

  /**
   * CE `apply_function`: move every point `p` of the tracked mobjects to
   * `fn(p)`, in 3 seconds unless `runTime` says otherwise. A vector stays
   * straight: its two ends move. Returns the animations, as `applyMatrix` does.
   */
  async applyFunction(
    fn: (p: number[]) => number[],
    { addedAnims = [], runTime = 3, ...config }: { addedAnims?: any[]; runTime?: number; [key: string]: any } = {},
  ): Promise<any[]> {
    const to = (p: number[]): number[] => toPoint(fn(p));
    const moves = this.transformableMobjects.map((m) => m instanceof Arrow
      ? new Transform(m, arrowBetween(m, to(m.getStart()), to(m.getEnd())), { ...config, runTime })
      : new ApplyPointwiseFunction(to, m, { ...config, runTime }));
    const anims = [...moves, ...this._followers(to, { ...config, runTime }), ...addedAnims];
    await this.play(...anims);
    return anims;
  }

  /**
   * CE `apply_nonlinear_transformation`: {@link applyFunction} for a function
   * that bends lines. The lines of `plane` are cut in short pieces first.
   */
  async applyNonlinearTransformation(
    fn: (p: number[]) => number[],
    options: { addedAnims?: any[]; runTime?: number; [key: string]: any } = {},
  ): Promise<any[]> {
    this.plane?.prepareForNonlinearTransform();
    return this.applyFunction(fn, options);
  }
}

// --- helpers ---------------------------------------------------------------

/** Multiply every opacity; `fade()` sets them, which would fill an outline. */
function dimmed(mob: Mobject, by: number): Mobject {
  for (const m of mob.getFamily() as any[]) {
    for (const key of ["fillOpacity", "strokeOpacity", "opacity"]) if (typeof m[key] === "number") m[key] *= by;
  }
  return mob;
}

/** One letter is the name of a vector: an arrow over a bold letter. */
function vectorName(name: string): string {
  return [...name].length === 1 ? `\\vec{\\textbf{${name}}}` : name;
}

/** CE `VectorScene.get_vector_label`. */
function nameLabel(vector: Arrow, name: string | Mobject, config: VectorLabelConfig): Mobject {
  const { atTip = false, direction = "left", rotate = false, color = vector.strokeColor, labelScaleFactor = 0.8 } = config;
  let label: Mobject;
  if (typeof name === "string") {
    label = new MathTex(vectorName(name));
    (label as any).setColor(color);
  } else if (name instanceof Mobject) {
    label = name;
  } else {
    throw new TypeError("getVectorLabel(vector, label): label must be a TeX string or a mobject.");
  }
  label.scale(labelScaleFactor);
  label.addBackgroundRectangle();
  if (atTip) return label.nextTo(vector.getEnd(), V.normalize(V.sub(vector.getEnd(), vector.getStart())), 0.1);
  // Beside a horizontal vector at the origin, then turned with it.
  const angle = vector.getAngle();
  if (!rotate) label.rotate(-angle, { aboutPoint: V.ORIGIN });
  const up = direction === "left";
  const near = up ? label.getBottom() : label.getTop();
  label.shift(V.add(V.neg(near), [0, up ? 0.1 : -0.1, 0]));
  label.rotate(angle, { aboutPoint: V.ORIGIN });
  return label.shift(V.midpoint(vector.getStart(), vector.getEnd()));
}

/** A copy of `arrow` from `start` to `end`. As in CE a very short one gets a smaller tip. */
function arrowBetween(arrow: Arrow, start: number[], end: number[]): Arrow {
  const target = arrow.copy();
  target.putStartAndEndOn(start, end);
  const length = V.distance(start, end);
  if (length < 0.1) (target.tip as Mobject | undefined)?.scale(length, { aboutPoint: end });
  return target;
}

function inverse(m: number[][]): number[][] {
  const n = m.length;
  if ((n !== 2 && n !== 3) || m.some((row) => row.length !== n)) throw new RangeError("LinearTransformationScene: the matrix must be 2x2 or 3x3.");
  const minor = (i: number, j: number): number => {
    const r = m.filter((_, k) => k !== i).map((row) => row.filter((_, k) => k !== j));
    return n === 2 ? r[0][0] : r[0][0] * r[1][1] - r[0][1] * r[1][0];
  };
  const cofactor = (i: number, j: number): number => ((i + j) % 2 ? -1 : 1) * minor(i, j);
  const det = m[0].reduce((sum, x, j) => sum + x * cofactor(0, j), 0);
  const inv = m.map((_, i) => m.map((_, j) => cofactor(j, i) / det));
  if (!inv.flat().every(Number.isFinite)) throw new RangeError(`LinearTransformationScene: the matrix ${JSON.stringify(m)} has no inverse.`);
  return inv;
}

function applyMatrixToPoint(matrix: number[][], p: number[]): number[] {
  const n = matrix.length;
  const out = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    let s = 0;
    const row = matrix[i];
    for (let j = 0; j < row.length; j++) s += row[j] * (p[j] ?? 0);
    out[i] = s;
  }
  return out;
}

function transpose(m: number[][]): number[][] {
  const rows = m.length;
  const cols = m[0]?.length ?? 0;
  const out: number[][] = [];
  for (let j = 0; j < cols; j++) {
    out[j] = [];
    for (let i = 0; i < rows; i++) out[j][i] = m[i][j];
  }
  return out;
}
