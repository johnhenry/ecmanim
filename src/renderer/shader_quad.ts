// The quad of a ShaderMobject for the Three backend (#161): its material, the uniforms of each frame, and
// errors of the GLSL compiler with the line numbers of the user's source. THREE is given, never imported.

import { clipPolygon } from "./solid_look.ts";

const VERTEX = /* glsl */ `attribute vec3 ecmPoint;
varying vec2 vUv;
varying vec3 vPoint;
void main() {
  vUv = uv;
  vPoint = ecmPoint;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
/** Stands on the line before the user's source, to find it in what is compiled. */
const MARK = "// ecmanim: source of ";
const MAIN = /\bvoid(\s+)main(\s*)\(\s*(?:void\s*)?\)/;

const names = (source: string, name: string): boolean => new RegExp(`\\b${name}\\b`).test(source);

/** The user's fragment shader, and below it a main() that lets the opacity of the mobject act. */
function fragmentOf(mob: any): string {
  const source: string = mob.fragmentShader;
  if (names(source, "uOpacity") || !MAIN.test(source)) return source;
  return `${source.replace(MAIN, "void$1ecmMain$2()")}
uniform float ecmOpacity;
void main() { ecmMain(); gl_FragColor.a *= ecmOpacity; }`;
}

export function shaderMaterial(THREE: any, mob: any): any {
  const mark = (kind: string, source: string): string => `${MARK}${mob.constructor?.name ?? "ShaderMobject"}.${kind}\n${source}`;
  return new THREE.ShaderMaterial({
    fragmentShader: mark("fragmentShader", fragmentOf(mob)),
    vertexShader: mob.vertexShader ? mark("vertexShader", mob.vertexShader) : VERTEX,
    uniforms: {}, side: THREE.DoubleSide, depthWrite: false, toneMapped: false,
  });
}

/** Give the material the values of this frame: the user's, and `uTime`, `uResolution` and `uOpacity` where the source has them. */
export function setShaderUniforms(material: any, mob: any, time: number, size: readonly number[]): void {
  const opacity = mob.opacity ?? 1, source = `${material.vertexShader}\n${material.fragmentShader}`;
  const values: Record<string, unknown> = { ecmOpacity: opacity };
  if (names(source, "uTime")) values.uTime = time;
  if (names(source, "uResolution")) values.uResolution = [...size];
  if (names(source, "uOpacity")) values.uOpacity = opacity;
  Object.assign(values, mob.uniformValues(time));
  for (const [name, value] of Object.entries(values)) (material.uniforms[name] ??= { value }).value = value;
}

/**
 * The rectangle, less what its clip planes take away, in triangles. `ecmPoint` is where a point of it is in the
 * scene, also when it is drawn elsewhere, and what the planes go by.
 */
export function shaderGeometry(THREE: any, corners: number[][], inScene: number[][] = corners, planes?: number[][]): any {
  const geometry = new THREE.BufferGeometry(), uv = [[0, 1], [1, 1], [1, 0], [0, 0]];
  const shape = clipPolygon([0, 1, 2, 3].map((i) => [...inScene[i].slice(0, 3), ...corners[i].slice(0, 3), ...uv[i]]), planes);
  const fan = shape.slice(2).flatMap((c, i) => [shape[0], c, shape[i + 1]]);
  const part = (from: number, to: number): any => new THREE.Float32BufferAttribute(fan.flatMap((p) => p.slice(from, to)), to - from);
  geometry.setAttribute("position", part(3, 6));
  geometry.setAttribute("ecmPoint", part(0, 3));
  geometry.setAttribute("uv", part(6, 8));
  return geometry;
}

/** What went wrong in a shader of the user's, with the lines counted in their source. Null when it is not one of theirs. */
export function shaderErrorText(source: string, log: string): string | null {
  const lines = source.split("\n"), at = lines.findIndex((line) => line.startsWith(MARK));
  if (at < 0) return null;
  const messages = log.split("\n").map((s) => s.replace(/\0/g, "").trim()).filter(Boolean).map((s) => {
    const found = /^(ERROR|WARNING):\s*\d+:(\d+):\s*(.*)$/.exec(s);
    if (!found) return s;
    const line = Number(found[2]) - (at + 1);
    return line >= 1 ? `line ${line}: ${found[3].replace(/\becmMain\b/g, "main")}\n    ${(lines[at + line] ?? "").trim()}` : found[3];
  });
  return `${lines[at].slice(MARK.length)} does not compile:\n${messages.join("\n")}`;
}
