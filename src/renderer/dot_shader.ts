// The dots of a DotCloud in WebGL: one quad that faces the camera, drawn once
// for each dot (instancing). The fragment shader cuts the circle out of it and
// draws the glow and the shading of `make3d()`, as ManimGL's shader does.
// THREE is injected, as in bezier_shader.ts.

import type { DotCloud } from "../mobject/dot_cloud.ts";
import { DOT_LIGHT } from "../mobject/dot_cloud.ts";

const VERT = /* glsl */ `
attribute vec3 dotCenter;
attribute float dotRadius;
attribute vec4 dotColor;
varying vec4 vColor;
varying vec2 vAt;
#include <clipping_planes_pars_vertex>

void main() {
  vColor = dotColor;
  vAt = position.xy;
  vec4 at = modelViewMatrix * vec4(dotCenter, 1.0);
  at.xy += position.xy * dotRadius;
  gl_Position = projectionMatrix * at;
  vec4 mvPosition = at;
  #include <clipping_planes_vertex>
}
`;

const FRAG = /* glsl */ `
uniform float uGlow;
uniform vec3 uShading; // reflectiveness, gloss, shadow
uniform bool uShaded;
uniform vec3 uLight;
varying vec4 vColor;
varying vec2 vAt;
#include <clipping_planes_pars_fragment>

void main() {
  #include <clipping_planes_fragment>
  float r = length(vAt);
  float edge = fwidth(r);
  float alpha = vColor.a * (1.0 - smoothstep(1.0 - edge, 1.0 + edge, r));
  vec3 color = vColor.rgb;
  if (uGlow > 0.0) {
    alpha = vColor.a * pow(max(0.0, 1.0 - r), uGlow);
  } else if (uShaded) {
    vec3 normal = vec3(vAt, sqrt(max(0.0, 1.0 - r * r)));
    float lit = dot(normal, uLight);
    float mirrored = 2.0 * lit * normal.z - uLight.z;
    float bright = max(lit, 0.0) * uShading.x + uShading.y * exp(-3.0 * (1.0 - mirrored) * (1.0 - mirrored));
    color = mix(color, vec3(1.0), min(1.0, bright));
    if (lit < 0.0) color = mix(color, vec3(0.0), min(1.0, -lit * uShading.z));
  }
  if (alpha <= 0.0) discard;
  gl_FragColor = vec4(color, alpha);
}
`;

/**
 * A mesh with the dots of `cloud`, or null when there is nothing to see. `points` are its centers, `scale` a factor
 * for its radii, and `depth` gives the distance order: with it, the far dots are drawn first.
 */
export function dotMesh(THREE: any, cloud: DotCloud, { points = cloud.points, scale = 1, depth }: { points?: number[][]; scale?: number; depth?: (p: number[]) => number } = {}): any {
  const opacity = cloud.opacity ?? 1;
  let order = points.map((_, i) => i).filter((i) => cloud.radiusAt(i) > 0 && (cloud.colorAt(i).a ?? 1) * opacity > 0);
  if (order.length === 0) return null;
  if (depth) {
    const at = points.map(depth);
    order = order.sort((i, j) => at[i] - at[j] || i - j);
  }
  // A few pixels more than the dot, for its soft edge, are cut off: the corners of the quad are at 1.1 radii.
  const c = 1.1, g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([-c, -c, 0, c, -c, 0, c, c, 0, -c, -c, 0, c, c, 0, -c, c, 0], 3));
  const attribute = (name: string, size: number, of: (i: number) => number[]): void => {
    g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(order.flatMap(of)), size));
  };
  attribute("dotCenter", 3, (i) => [points[i][0], points[i][1], points[i][2] ?? 0]);
  attribute("dotRadius", 1, (i) => [cloud.radiusAt(i) * scale]);
  attribute("dotColor", 4, (i) => { const k = cloud.colorAt(i); return [k.r, k.g, k.b, (k.a ?? 1) * opacity]; });
  g.instanceCount = order.length;
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uGlow: { value: cloud.glowFactor },
      uShaded: { value: !!cloud.shading },
      uShading: { value: new THREE.Vector3(...(cloud.shading ?? [0, 0, 0])) },
      uLight: { value: new THREE.Vector3(...DOT_LIGHT) },
    },
    vertexShader: VERT, fragmentShader: FRAG, clipping: true,
    transparent: true, depthTest: true, depthWrite: false, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(g, material);
  // Its box is that of the one quad, so Three.js would leave it out when that is not in view.
  mesh.frustumCulled = false;
  return mesh;
}
