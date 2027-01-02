// Shadow maps of the light mobjects with `castShadow` (#180), and the picture of an EnvironmentLight.
// The lights and meshes of ThreeRenderer are made again for each frame; what is costly to make is kept here.

/** A shadow has no opacity of its own: a shape that is half transparent leaves out half of its pixels in the map (interleaved gradient noise). */
const FADE = `if (ecmShadow < 1.0 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) >= ecmShadow) discard;`;

interface Caster { depth: any; distance: any; share: { value: number } }

export class ThreeShadows {
  private THREE: any;
  private renderer: any;
  private maps = new Map<any, { kind: string; size: number; shadow: any }>();
  private used = new Set<any>();
  private lights: Array<{ mob: any; light: any }> = [];
  private casters: Caster[] = [];
  private count = 0;

  constructor(THREE: any, renderer: any) {
    this.THREE = THREE;
    this.renderer = renderer;
  }

  /** `light`, made for the mobject `mob`, throws shadows in this frame. */
  add(mob: any, light: any): void {
    const size = Math.round(mob.shadowMapSize);
    let kept = this.maps.get(mob);
    if (kept && (kept.kind !== mob.lightType || kept.size !== size)) { kept.shadow.dispose(); kept = undefined; }
    if (!kept) {
      kept = { kind: mob.lightType, size, shadow: light.shadow };
      kept.shadow.mapSize.set(size, size);
      kept.shadow.bias = -0.0002;
      this.maps.set(mob, kept);
    }
    light.shadow = kept.shadow;
    light.shadow.intensity = mob.shadowStrength;
    light.castShadow = true;
    this.used.add(mob);
    this.lights.push({ mob, light });
  }

  /** Whether the frame that is being built has shadows. */
  get on(): boolean { return this.lights.length > 0; }

  /** `mesh` throws a shadow and gets those of others. One that is half transparent throws half a shadow. */
  cast(mesh: any, opacity = 1): void {
    const c = (this.casters[this.count++] ??= this.caster());
    c.share.value = opacity;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.customDepthMaterial = c.depth;
    mesh.customDistanceMaterial = c.distance;
    mesh.material.clipShadows = true;
  }

  private caster(): Caster {
    const { THREE } = this, share = { value: 1 };
    const made = (Type: any): any => {
      // The offset grows with the slope of a face to the light, so that a face does not shade itself. An offset along
      // the normal does not do: the normals of our flat faces can point to either side.
      const material = new Type({ side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4 });
      material.onBeforeCompile = (shader: any) => {
        shader.uniforms.ecmShadow = share;
        shader.fragmentShader = `uniform float ecmShadow;\n${shader.fragmentShader.replace("void main() {", `void main() {\n${FADE}`)}`;
      };
      return material;
    };
    return { share, depth: made(THREE.MeshDepthMaterial), distance: made(THREE.MeshDistanceMaterial) };
  }

  /** Aim the cameras of the shadows at everything in `group` that throws one. Called when the frame is complete. */
  fit(group: any): void {
    const { THREE } = this;
    this.renderer.shadowMap.enabled = this.on;
    if (this.on) {
      const all = new THREE.Box3();
      for (const mesh of group.children) {
        if (!mesh.castShadow) continue;
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        all.union(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrix));
      }
      if (all.isEmpty()) all.set(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
      const ball = all.getBoundingSphere(new THREE.Sphere()), r = Math.max(ball.radius, 0.01) * 1.01;
      for (const { mob, light } of this.lights) {
        const camera = light.shadow.camera;
        if (mob.lightType === "sun") {
          // Only the direction counts for the light, so that it can stand where the map shows everything.
          const way = light.position.clone().sub(light.target.position);
          if (way.lengthSq() === 0) way.set(0, 0, 1);
          light.target.position.copy(ball.center);
          light.position.copy(ball.center).addScaledVector(way.normalize(), 2 * r);
          Object.assign(camera, { left: -r, right: r, top: r, bottom: -r, near: r / 2, far: 3.5 * r });
        } else {
          camera.near = 0.05;
          camera.far = light.distance || light.position.distanceTo(ball.center) + r;
          // A map cannot show a half turn: at the rim of a very wide cone there are no shadows.
          if (mob.lightType === "spot") light.shadow.focus = Math.min(1, 1.4 / light.angle);
        }
        camera.updateProjectionMatrix();
      }
    }
    for (const [mob, kept] of this.maps) if (!this.used.has(mob)) { kept.shadow.dispose(); this.maps.delete(mob); }
  }

  /** Before the next frame. */
  reset(): void {
    this.lights = [];
    this.used.clear();
    this.count = 0;
  }

  dispose(): void {
    for (const { shadow } of this.maps.values()) shadow.dispose();
    for (const c of this.casters) { c.depth.dispose(); c.distance.dispose(); }
    this.maps.clear();
    this.casters = [];
    this.reset();
  }
}

/** Gives a three scene the picture of an `EnvironmentLight`, and takes it away again. */
export class ThreeEnvironment {
  private image: any = null;
  private texture: any = null;

  /** `mob`: the light, or null. `upright`: z is up, as in a 3D scene. Three itself has y up. */
  set(THREE: any, scene: any, mob: any, upright: boolean): void {
    if (mob?.image !== this.image) {
      this.dispose();
      this.image = mob?.image ?? null;
      if (this.image?.isTexture) {
        if (this.image.mapping === THREE.UVMapping) this.image.mapping = THREE.EquirectangularReflectionMapping;
      } else if (this.image) {
        this.texture = Object.assign(new THREE.Texture(this.image), { mapping: THREE.EquirectangularReflectionMapping, minFilter: THREE.LinearFilter, generateMipmaps: false, needsUpdate: true });
      }
    }
    const now = this.texture ?? this.image;
    if (!now && !scene.environment) return;
    scene.environment = now;
    if (!mob) return;
    scene.environmentIntensity = mob.intensity * (mob.opacity ?? 1);
    if (upright) scene.environmentRotation.set(Math.PI / 2, 0, mob.rotation, "ZYX");
    else scene.environmentRotation.set(0, mob.rotation, 0, "XYZ");
  }

  dispose(): void {
    this.texture?.dispose();
    this.texture = this.image = null;
  }
}
