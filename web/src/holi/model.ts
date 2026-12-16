import * as THREE from "three";
import type { Pose } from "./types";
import { clamp, lerp } from "./pose";
import { velvetNormalMap } from "./textures";

/*
 * Holi, built in code: a soft bell-shaped ghost with a light face patch, a thick
 * rounded asymmetric hem and two stubby mitten arms. One skinned body mesh with a
 * 4-bone spine (root → spine → chest → head), separate eye / lid / brow / mouth
 * parts that ride on the head bone, and 3-joint arms (shoulder → elbow → hand).
 *
 * Units: the body is 1.0 tall, standing on y = 0, facing +z.
 */

const C = {
  body: "#8A5DD5",
  bodyDeep: "#6440B4",
  face: "#C8ABF3",
  lid: "#9670DA",
  crease: "#4D3189",
  eye: "#FBF0DC",
  pupil: "#2A1A49",
  ink: "#352260",
  mouthIn: "#3B2366",
};

// Half-profile of the bell (radius, height), from the crown down to the hem and in under it.
const PROFILE: [number, number][] = [
  [0.0, 1.0], [0.0892, 0.99], [0.1531, 0.97], [0.2135, 0.94], [0.2702, 0.9], [0.3226, 0.85], [0.3626, 0.8], [0.3939, 0.75], [0.4186, 0.7], [0.4378, 0.65], [0.4522, 0.6], [0.4622, 0.55], [0.4681, 0.5], [0.474, 0.42], [0.484, 0.34], [0.5, 0.25], [0.522, 0.16], [0.543, 0.085], [0.548, 0.038], [0.53, 0.009], [0.49, 0.0], [0.4, 0.012], [0.2, 0.03], [0.0, 0.036],
];
const SX = 0.95, SZ = 0.8; // a bit flatter front to back

/** The fixed asymmetric hem: one gentle wave, lower on the viewer's left. */
function hemShape(th: number) {
  return 0.018 * Math.sin(th - 0.3) + 0.026 * Math.sin(4 * th + 0.9) + 0.01 * Math.sin(7 * th + 2.0);
}

export interface Arm {
  shoulder: THREE.Group; elbow: THREE.Group; hand: THREE.Group; side: 1 | -1;
}
export interface Eye {
  root: THREE.Group; pupil: THREE.Vector3; lidU: THREE.Group; lidL: THREE.Group; size: number;
}

export class HoliModel {
  readonly root = new THREE.Group();     // placed in the scene; bob and squash
  readonly pivot = new THREE.Group();    // overall yaw / lean
  readonly bones: { root: THREE.Bone; spine: THREE.Bone; chest: THREE.Bone; head: THREE.Bone };
  readonly body: THREE.SkinnedMesh;
  readonly armR: Arm; readonly armL: Arm;
  readonly eyeR: Eye; readonly eyeL: Eye;
  readonly browR: THREE.Group; readonly browL: THREE.Group;
  readonly mouth: THREE.Group;
  private mouthLine: THREE.Mesh; private mouthHole: THREE.Mesh;
  private mouthKey = "";
  private uniforms = { uTime: { value: 0 }, uHemAmp: { value: 1 } };
  private hemPhase = 0;
  private velvet: THREE.Texture;
  private mats: THREE.Material[] = [];
  private geos: THREE.BufferGeometry[] = [];
  /** Hit area for taps (bind-pose bounding volume). */
  readonly hit: THREE.Mesh;

  constructor() {
    this.velvet = velvetNormalMap();
    const skin = this.velvetMaterial(C.body, true);
    const geo = this.buildBody();
    this.geos.push(geo);

    // ---- skeleton
    const root = new THREE.Bone(), spine = new THREE.Bone(), chest = new THREE.Bone(), head = new THREE.Bone();
    spine.position.y = 0.18; chest.position.y = 0.18; head.position.y = 0.14; // world: 0, .18, .36, .50
    root.add(spine); spine.add(chest); chest.add(head);
    this.bones = { root, spine, chest, head };
    this.body = new THREE.SkinnedMesh(geo, skin);
    this.body.add(root);
    this.body.updateMatrixWorld(true);
    this.body.bind(new THREE.Skeleton([root, spine, chest, head]));
    this.body.frustumCulled = false;
    this.pivot.add(this.body);
    this.root.add(this.pivot);

    // surface lookups run on a plain mesh in bind pose
    const probe = new THREE.Mesh(geo);
    const at = (th: number, y: number, inset = 0) => surfaceAt(probe, th, y, inset);

    // ---- face features ride on the head bone (world y .50)
    const headOrigin = new THREE.Vector3(0, 0.5, 0);
    const mk = (parent: THREE.Object3D, s: { p: THREE.Vector3; n: THREE.Vector3 }) => {
      const g = new THREE.Group();
      g.position.copy(s.p).sub(headOrigin);
      g.quaternion.setFromRotationMatrix(frame(s.n));
      parent.add(g); return g;
    };
    this.eyeR = this.buildEye(mk(head, at(-0.3, 0.6)), 1.0);
    this.eyeL = this.buildEye(mk(head, at(0.5, 0.67)), 0.86);
    this.browR = this.buildBrow(mk(head, at(-0.36, 0.755)), -1);
    this.browL = this.buildBrow(mk(head, at(0.4, 0.83)), 1);
    this.mouth = mk(head, at(0.16, 0.54));
    const ink = this.flat(C.ink, 0.75);
    this.mouthLine = new THREE.Mesh(new THREE.BufferGeometry(), ink);
    this.mouthHole = new THREE.Mesh(new THREE.CircleGeometry(1, 32), this.flat(C.mouthIn, 0.9));
    this.mouthHole.position.z = 0.002;
    this.mouth.add(this.mouthHole, this.mouthLine);

    // ---- arms ride on the chest bone (world y .36)
    const chestOrigin = new THREE.Vector3(0, 0.36, 0);
    const armMat = this.velvetMaterial(C.body, false);
    const placeArm = (th: number, y: number, side: 1 | -1) => {
      const s = at(th, y, 0.035);
      const arm = this.buildArm(armMat, side);
      arm.shoulder.position.copy(s.p).sub(chestOrigin);
      chest.add(arm.shoulder);
      return arm;
    };
    this.armR = placeArm(-1.5, 0.4, -1);
    this.armL = placeArm(1.42, 0.47, 1);

    // tap target
    this.hit = new THREE.Mesh(new THREE.SphereGeometry(0.58, 12, 8), new THREE.MeshBasicMaterial({ visible: false }));
    this.hit.position.y = 0.5; this.hit.scale.set(1, 0.95, 0.85);
    this.pivot.add(this.hit);
  }

  // ------------------------------------------------------------------ geometry
  private buildBody(): THREE.BufferGeometry {
    const curve = new THREE.CatmullRomCurve3(PROFILE.map(([r, y]) => new THREE.Vector3(r, y, 0)), false, "centripetal", 0.5);
    const V = 96, U = 112;
    const prof = curve.getSpacedPoints(V);
    const pos: number[] = [], uv: number[] = [], col: number[] = [], th: number[] = [], hem: number[] = [];
    const sIdx: number[] = [], sW: number[] = [];
    const cBody = new THREE.Color(C.body), cFace = new THREE.Color(C.face), cDeep = new THREE.Color(C.bodyDeep);
    const tmp = new THREE.Color();
    const boneY = [0, 0.18, 0.36, 0.5];
    for (let j = 0; j <= V; j++) {
      const { x: r, y: y0 } = prof[j];
      const bottom = clamp((0.24 - y0) / 0.2, 0, 1) * (j > V * 0.55 ? 1 : 0);
      const under = j > V * 0.82 ? clamp((j - V * 0.82) / (V * 0.06), 0, 1) : 0;
      for (let i = 0; i <= U; i++) {
        const a = (i / U) * Math.PI * 2 - Math.PI; // -π..π, 0 = front
        const y = y0 + hemShape(a) * bottom * bottom;
        pos.push(Math.sin(a) * r * SX, y, Math.cos(a) * r * SZ);
        uv.push(i / U, j / V);
        th.push(a); hem.push(bottom * bottom);
        // colour: body, light face patch (soft rounded rectangle, tilted up to the viewer's right), deeper underside
        const ty = y0 - 0.07 * (a - 0.08);
        const dx = Math.abs(a - 0.08) / 0.92, dy = Math.abs(ty - 0.65) / 0.24;
        const d = Math.pow(dx, 4) + Math.pow(dy, 4);
        const face = r > 0.2 ? 1 - smoothstep(0.45, 1.25, d) : 0;
        tmp.copy(cBody).lerp(cFace, face);
        tmp.lerp(cDeep, under * 0.45 + (1 - smoothstep(0.0, 0.12, y0)) * 0.2);
        // gentle darkening toward the back for depth
        tmp.multiplyScalar(1 - 0.08 * (1 - Math.cos(a)) * 0.5);
        col.push(tmp.r, tmp.g, tmp.b);
        // skin: blend between the two nearest spine bones by height
        let b = 0; while (b < 3 && y0 > boneY[b + 1]) b++;
        if (b >= 3) { sIdx.push(3, 0, 0, 0); sW.push(1, 0, 0, 0); }
        else {
          const t = smoothstep(boneY[b], boneY[b + 1], y0);
          sIdx.push(b, b + 1, 0, 0); sW.push(1 - t, t, 0, 0);
        }
      }
    }
    const idx: number[] = [];
    for (let j = 0; j < V; j++) for (let i = 0; i < U; i++) {
      const a = j * (U + 1) + i, b = a + U + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute("aTheta", new THREE.Float32BufferAttribute(th, 1));
    g.setAttribute("aHem", new THREE.Float32BufferAttribute(hem, 1));
    g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(sIdx, 4));
    g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(sW, 4));
    g.setIndex(idx);
    g.computeVertexNormals();
    fixSeamNormals(g, U, V);
    g.computeBoundingSphere();
    return g;
  }

  private buildEye(g: THREE.Group, size: number): Eye {
    const root = new THREE.Group();
    root.scale.set(0.138 * size, 0.116 * size, 0.018);
    g.add(root);
    const eyeMat = new THREE.MeshStandardMaterial({ color: C.eye, roughness: 0.62, metalness: 0, envMapIntensity: 0.4 });
    const pu = { uPupil: { value: new THREE.Vector3(0, 0, 0.5) }, uPupilColor: { value: new THREE.Color(C.pupil) } };
    eyeMat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, pu);
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vEyeP;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvEyeP = position;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vEyeP;\nuniform vec3 uPupil;\nuniform vec3 uPupilColor;")
        .replace("#include <color_fragment>", `#include <color_fragment>
          vec2 dp = (vEyeP.xy - uPupil.xy) / vec2(1.0, 1.1);
          float pr = uPupil.z;
          float aa = fwidth(length(dp)) * 1.2 + 0.004;
          float pm = (1.0 - smoothstep(pr - aa, pr + aa, length(dp))) * step(0.0, vEyeP.z);
          diffuseColor.rgb = mix(diffuseColor.rgb, uPupilColor, pm);
          diffuseColor.rgb *= 1.0 - 0.18 * smoothstep(0.55, 1.0, length(vEyeP.xy));`);
    };
    this.mats.push(eyeMat);
    const ball = new THREE.Mesh(this.geo(new THREE.SphereGeometry(1, 48, 28)), eyeMat);
    root.add(ball);
    const pupil = pu.uPupil.value;
    // eyelids: thin shells a touch bigger than the eyeball, rotated to open / close
    const lidMat = this.velvetMaterial(C.lid, false, true);
    const lidU = new THREE.Group(), lidL = new THREE.Group();
    const upper = new THREE.Mesh(this.geo(new THREE.SphereGeometry(1.012, 40, 16, 0, Math.PI * 2, 0, Math.PI / 2)), lidMat);
    const crease = new THREE.Mesh(this.geo(new THREE.TorusGeometry(1.012, 0.04, 8, 64)), this.flat(C.crease, 0.7));
    crease.rotation.x = Math.PI / 2;
    lidU.add(upper, crease);
    const lower = new THREE.Mesh(this.geo(new THREE.SphereGeometry(1.02, 40, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2)), lidMat);
    lidL.add(lower);
    root.add(lidU, lidL);
    return { root, pupil, lidU, lidL, size };
  }

  private buildBrow(g: THREE.Group, side: 1 | -1): THREE.Group {
    const b = new THREE.Group();
    const pts = [new THREE.Vector3(-1, -0.18, 0), new THREE.Vector3(-0.45, 0.2, 0), new THREE.Vector3(0.2, 0.32, 0), new THREE.Vector3(1, 0.08, 0)];
    if (side < 0) pts.forEach((p) => (p.x = -p.x));
    const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.19, 8, false);
    const m = new THREE.Mesh(this.geo(capTube(tube)), this.flat(C.ink, 0.7));
    m.scale.set(0.058, 0.058, 0.058);
    b.add(m);
    g.add(b);
    return b;
  }

  private buildArm(mat: THREE.Material, side: 1 | -1): Arm {
    const shoulder = new THREE.Group(), elbow = new THREE.Group(), hand = new THREE.Group();
    const up = new THREE.Mesh(this.geo(new THREE.CapsuleGeometry(0.066, 0.07, 6, 16)), mat);
    up.position.y = -0.045;
    elbow.position.y = -0.1;
    const mitt = new THREE.Mesh(this.geo(new THREE.CapsuleGeometry(0.08, 0.05, 8, 20)), mat);
    mitt.position.y = -0.07; mitt.scale.set(1.05, 1, 0.85);
    hand.add(mitt);
    elbow.add(hand);
    shoulder.add(up, elbow);
    return { shoulder, elbow, hand, side };
  }

  // ------------------------------------------------------------------ materials
  private velvetMaterial(color: string, vertexColors: boolean, small = false) {
    const m = new THREE.MeshPhysicalMaterial({
      color: vertexColors ? "#ffffff" : color,
      vertexColors,
      roughness: 0.82,
      metalness: 0,
      sheen: 1,
      sheenRoughness: 0.42,
      sheenColor: new THREE.Color("#F2E9FF"),
      normalMap: this.velvet,
      normalScale: new THREE.Vector2(small ? 0.15 : 0.38, small ? 0.15 : 0.38),
    });
    m.normalMap!.repeat.set(small ? 2 : 14, small ? 2 : 9);
    if (vertexColors) {
      const u = this.uniforms;
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uTime = u.uTime; sh.uniforms.uHemAmp = u.uHemAmp;
        sh.vertexShader = sh.vertexShader
          .replace("#include <common>", "#include <common>\nattribute float aTheta;\nattribute float aHem;\nuniform float uTime;\nuniform float uHemAmp;")
          .replace("#include <begin_vertex>", `#include <begin_vertex>
            float hw = aHem * uHemAmp;
            transformed.y += hw * 0.02 * (0.6 * sin(aTheta * 4.0 + uTime) + 0.4 * sin(aTheta * 5.0 - uTime * 0.7 + 1.3));
            transformed.xz *= 1.0 + hw * 0.012 * sin(aTheta * 2.0 + uTime + 1.1);`);
      };
    }
    this.mats.push(m);
    return m;
  }
  private flat(color: string, rough: number) {
    const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0, side: THREE.DoubleSide });
    this.mats.push(m); return m;
  }
  private geo<T extends THREE.BufferGeometry>(g: T): T { this.geos.push(g); return g; }

  // ------------------------------------------------------------------ pose
  apply(p: Pose, dt: number) {
    const { root, spine, chest, head } = this.bones;
    // body
    const st = p.squash; // + stretch, - squash
    this.root.position.y = p.bodyY;
    this.root.scale.set(1 - st * 0.5, 1 + st, 1 - st * 0.5);
    this.pivot.rotation.set(p.bodyPitch * 0.5, p.bodyYaw, p.bodyLean * 0.5);
    root.rotation.set(0, 0, 0);
    spine.rotation.set(p.bodyPitch * 0.25, 0, p.bodyLean * 0.25);
    chest.scale.set(1 + p.breath * 0.025, 1 + p.breath * 0.012, 1 + p.breath * 0.025);
    chest.rotation.set(p.bodyPitch * 0.25, p.bodyYaw * 0.1, p.bodyLean * 0.25);
    head.rotation.set(p.headPitch, p.headYaw, p.headRoll, "YXZ");
    // hem wave runs on the GPU; speed and amplitude follow the mood
    this.hemPhase += dt * 1.7 * p.hemSpeed;
    this.uniforms.uTime.value = this.hemPhase;
    this.uniforms.uHemAmp.value = p.hemAmp;
    // arms
    this.poseArm(this.armR, p.armR_raise, p.armR_fwd, p.armR_elbow, p.armR_hand);
    this.poseArm(this.armL, p.armL_raise, p.armL_fwd, p.armL_elbow, p.armL_hand);
    // eyes
    this.poseEye(this.eyeR, p.lidU_R, p.lidL_R, p);
    this.poseEye(this.eyeL, p.lidU_L, p.lidL_L, p);
    // brows: raise along the surface, tilt around their centre
    this.browR.position.y = p.browR_y * 0.028; this.browR.rotation.z = -p.browR_tilt * 0.35;
    this.browL.position.y = p.browL_y * 0.028; this.browL.rotation.z = p.browL_tilt * 0.35;
    // mouth
    this.poseMouth(p.mouthSmile, p.mouthOpen, p.mouthWide, p.mouthSkew);
  }

  /**
   * raise: elevation from hanging down (0) through sideways (π/2) to overhead (~2.7).
   * fwd: swing from straight out to the side (0) to forward (π/2) and across the chest (> π/2).
   * elbow / hand: bend toward up (+) or down (−) in the arm's own plane.
   */
  private poseArm(a: Arm, raise: number, fwd: number, elbow: number, hand: number) {
    const s = Math.sin(raise);
    _d.set(a.side * s * Math.cos(fwd), -Math.cos(raise), s * Math.sin(fwd)).normalize();
    a.shoulder.quaternion.setFromUnitVectors(_down, _d);
    // bend axis: perpendicular to the arm and to "up" (forward when up is parallel)
    _ax.crossVectors(_d, Math.abs(_d.y) > 0.97 ? _fwd : _up).normalize();
    if (Math.abs(_d.y) > 0.97) _ax.multiplyScalar(-1);
    _q.copy(a.shoulder.quaternion).invert();
    _ax.applyQuaternion(_q);
    a.elbow.quaternion.setFromAxisAngle(_ax, elbow);
    a.hand.quaternion.setFromAxisAngle(_ax, hand);
  }

  private poseEye(e: Eye, up: number, low: number, p: Pose) {
    const s = p.eyeScale;
    e.root.scale.set(0.138 * e.size * s, 0.116 * e.size * s, 0.018);
    e.lidU.rotation.x = lerp(1.5, -1.3, clamp(up, 0, 1));
    e.lidL.rotation.x = lerp(1.5, 0.05, clamp(low, 0, 1));
    // pupil centre on the eyeball's front, kept inside the white
    e.pupil.set(clamp(p.pupilX, -1, 1) * 0.38, clamp(p.pupilY, -1, 1) * 0.32, 0.68 * p.pupilSize);
  }

  private poseMouth(smile: number, open: number, wide: number, skew: number) {
    const key = [smile, open, wide, skew].map((v) => v.toFixed(2)).join();
    if (key === this.mouthKey) return;
    this.mouthKey = key;
    const w = 0.036 * wide;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 10; i++) {
      const x = (i / 10) * 2 - 1;
      const y = -smile * 0.5 * (1 - x * x) + skew * 0.22 * x + open * 0.15 * (1 - x * x) * 0;
      pts.push(new THREE.Vector3(x * w, y * w, 0.004));
    }
    const old = this.mouthLine.geometry;
    this.mouthLine.geometry = capTube(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 20, 0.0088, 6, false));
    old.dispose();
    // open mouth: a dark rounded opening under the line
    const o = clamp(open, 0, 1);
    this.mouthHole.visible = o > 0.02;
    const cy = -smile * 0.5 * w;
    this.mouthHole.position.set(0, cy - o * 0.012, 0.002);
    this.mouthHole.scale.set(w * (0.55 + 0.3 * o), Math.max(0.001, o * 0.026), 1);
  }

  dispose() {
    this.geos.forEach((g) => g.dispose());
    this.mouthLine.geometry.dispose();
    this.mats.forEach((m) => m.dispose());
    this.velvet.dispose();
  }
}

// ------------------------------------------------------------------ helpers
const _d = new THREE.Vector3(), _ax = new THREE.Vector3(), _q = new THREE.Quaternion();
const _down = new THREE.Vector3(0, -1, 0), _up = new THREE.Vector3(0, 1, 0), _fwd = new THREE.Vector3(0, 0, 1);
function smoothstep(a: number, b: number, x: number) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

const ray = new THREE.Raycaster();
function surfaceAt(mesh: THREE.Mesh, th: number, y: number, inset: number) {
  const o = new THREE.Vector3(Math.sin(th) * 2, y, Math.cos(th) * 2);
  ray.set(o, new THREE.Vector3(-Math.sin(th), 0, -Math.cos(th)).normalize());
  const hit = ray.intersectObject(mesh, false)[0];
  const n = hit?.face?.normal.clone() ?? new THREE.Vector3(Math.sin(th), 0, Math.cos(th));
  const p = (hit?.point ?? new THREE.Vector3(0, y, 0)).clone().addScaledVector(n, -inset);
  return { p, n };
}

/** Rotation whose +z is the surface normal and +y stays as close to world up as possible. */
function frame(n: THREE.Vector3) {
  const z = n.clone().normalize();
  const x = new THREE.Vector3(0, 1, 0).cross(z).normalize();
  const y = z.clone().cross(x).normalize();
  return new THREE.Matrix4().makeBasis(x, y, z);
}

/** Close the ends of a tube with round caps so strokes look like soft clay. */
function capTube(t: THREE.TubeGeometry): THREE.BufferGeometry {
  const params = t.parameters;
  const r = params.radius;
  const caps: THREE.BufferGeometry[] = [];
  for (const u of [0, 1]) {
    const s = new THREE.SphereGeometry(r, 8, 6);
    const p = params.path.getPointAt(u);
    s.translate(p.x, p.y, p.z);
    caps.push(s);
  }
  const merged = mergeSimple([t, ...caps]);
  t.dispose(); caps.forEach((c) => c.dispose());
  return merged;
}

function mergeSimple(gs: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  let off = 0;
  for (const g of gs) {
    const p = g.getAttribute("position"), n = g.getAttribute("normal");
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i), n.getZ(i)); }
    const ix = g.getIndex();
    if (ix) for (let i = 0; i < ix.count; i++) idx.push(ix.getX(i) + off);
    else for (let i = 0; i < p.count; i++) idx.push(i + off);
    off += p.count;
  }
  const m = new THREE.BufferGeometry();
  m.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  m.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  m.setIndex(idx);
  return m;
}

/** The lathe seam (first and last column) shares positions: average their normals so no line shows. */
function fixSeamNormals(g: THREE.BufferGeometry, U: number, V: number) {
  const n = g.getAttribute("normal") as THREE.BufferAttribute;
  for (let j = 0; j <= V; j++) {
    const a = j * (U + 1), b = a + U;
    const x = (n.getX(a) + n.getX(b)) / 2, y = (n.getY(a) + n.getY(b)) / 2, z = (n.getZ(a) + n.getZ(b)) / 2;
    const l = Math.hypot(x, y, z) || 1;
    n.setXYZ(a, x / l, y / l, z / l); n.setXYZ(b, x / l, y / l, z / l);
  }
  // crown and underside poles: point straight up / down
  for (let i = 0; i <= U; i++) { n.setXYZ(i, 0, 1, 0); n.setXYZ(V * (U + 1) + i, 0, -1, 0); }
  n.needsUpdate = true;
}
