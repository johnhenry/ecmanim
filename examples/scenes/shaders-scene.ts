// The scene of examples/shaders.ts.

import { FadeIn, Scene, ShaderMobject, ValueTracker } from "ecmanim/browser-three";

const MANDELBROT = `
uniform float zoom;
varying vec3 vPoint;
void main() {
  vec2 c = vec2(-0.7453, 0.1127) + vPoint.xy / (2.5 * zoom), z = vec2(0.0);
  float n = 0.0;
  for (int i = 0; i < 300; i++) {
    z = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c;
    if (dot(z, z) > 64.0) break;
    n += 1.0;
  }
  float smoothed = n - log2(log2(dot(z, z)));
  gl_FragColor = vec4(n >= 300.0 ? vec3(0.0) : 0.5 + 0.5 * cos(0.12 * smoothed + vec3(3.4, 4.0, 4.6)), 1.0);
}`;

const NEWTON = `
uniform float uTime;
varying vec3 vPoint;
vec2 mul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
vec2 div(vec2 a, vec2 b) { return mul(a, vec2(b.x, -b.y)) / dot(b, b); }
vec2 root(int k) { float a = 2.0944 * float(k) + 0.4 * uTime; return vec2(cos(a), sin(a)); }
void main() {
  vec2 z = vPoint.xy / 2.0;
  for (int i = 0; i < 30; i++) {
    vec2 a = z - root(0), b = z - root(1), c = z - root(2);
    z -= div(mul(mul(a, b), c), mul(a, b) + mul(b, c) + mul(c, a));
  }
  float a = distance(z, root(0)), b = distance(z, root(1)), c = distance(z, root(2));
  vec3 color = a < b && a < c ? vec3(0.35, 0.77, 0.87) : b < c ? vec3(0.51, 0.76, 0.40) : vec3(0.99, 0.38, 0.33);
  gl_FragColor = vec4(color, 1.0);
}`;

export default class Shaders extends Scene {
  async construct() {
    const zoom = new ValueTracker(1);
    const first = new ShaderMobject({ width: 14.3, height: 8, fragmentShader: MANDELBROT, uniforms: { zoom } });
    this.add(first);
    await this.play(zoom.animate.setValue(120), { runTime: 4 });
    const second = new ShaderMobject({ width: 14.3, height: 8, fragmentShader: NEWTON });
    await this.play(new FadeIn(second), { runTime: 1 });
    await this.wait(2);
  }
}
