// Scenes for reasoning about vectors and linear transformations. Mirrors
// ManimCommunity's manim/scene/vector_space_scene.py — VectorScene (a plane +
// helpers for adding/labeling vectors) and LinearTransformationScene (animates
// applying a matrix to a background NumberPlane, the basis vectors, and any
// tracked "transformable" mobjects).

import { Scene } from "./Scene.ts";
import type { SceneConfig } from "./Scene.ts";
import { NumberPlane, Axes } from "../mobject/coordinate_systems.ts";
import { Vector } from "../mobject/vectors.ts";
import { Arrow, Rectangle } from "../mobject/geometry.ts";
import { VGroup } from "../mobject/VMobject.ts";
import { Mobject } from "../mobject/Mobject.ts";
import { Transform } from "../animation/Animation.ts";
import { ApplyMatrix, ApplyPointwiseFunction } from "../animation/transform_extra.ts";
import { MathTex, Tex } from "../mobject/mathtex.ts";
import * as V from "../core/math/vector.ts";
import { YELLOW, GREEN, RED } from "../core/color.ts";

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

  constructor(config: LinearTransformationSceneConfig = {}) {
    super(config);
    this.showBasisVectors = config.showBasisVectors ?? true;
    this.iHatColor = config.iHatColor ?? GREEN;
    this.jHatColor = config.jHatColor ?? RED;
    this.transformableMobjects = [];
    this.basisVectors = new VGroup();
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
    // Under the lowest vector; what lies above the vectors stays there.
    const at = this.mobjects.findIndex((m) => m instanceof Arrow && this.transformableMobjects.includes(m));
    this.add(square);
    if (at >= 0) this.mobjects.splice(at, 0, ...this.mobjects.splice(this.mobjects.indexOf(square), 1));
    return square;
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
    const anims = [...this.buildMatrixAnimations(matrix, config), ...addedAnims];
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
    const anims = [...moves, ...addedAnims];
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

/** CE `VectorScene.get_vector_label`. */
function nameLabel(vector: Arrow, name: string | Mobject, config: VectorLabelConfig): Mobject {
  const { atTip = false, direction = "left", rotate = false, color = vector.strokeColor, labelScaleFactor = 0.8 } = config;
  let label: Mobject;
  if (typeof name === "string") {
    label = new MathTex([...name].length === 1 ? `\\vec{\\textbf{${name}}}` : name);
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
