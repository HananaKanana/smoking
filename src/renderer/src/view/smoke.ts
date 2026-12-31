import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { T } from '../tuning'

/**
 * 屏幕空间的二维流体（稳定流体法），最后叠在三维画面上。
 * 坐标用 uv（左下角 0,0），速度单位是「屏幕高度 / 秒」。
 * 染料贴图 r = 烟头青烟，g = 呼出的烟。
 */

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`

const ADVECT = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uVelocity, uSource;
uniform vec2 uTexel;
uniform float uDt, uAspect, uKeep;
uniform bool uSharp;

// Catmull-Rom 采样：普通线性采样几秒就会把细烟丝糊掉
vec4 sharp(vec2 uv) {
  vec2 p = uv / uTexel, c = floor(p - 0.5) + 0.5, f = p - c;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 t0 = (c - 1.0) * uTexel, t3 = (c + 2.0) * uTexel, t12 = (c + w2 / w12) * uTexel;
  vec4 r = vec4(0.0);
  r += texture2D(uSource, vec2(t0.x, t0.y)) * w0.x * w0.y;
  r += texture2D(uSource, vec2(t12.x, t0.y)) * w12.x * w0.y;
  r += texture2D(uSource, vec2(t3.x, t0.y)) * w3.x * w0.y;
  r += texture2D(uSource, vec2(t0.x, t12.y)) * w0.x * w12.y;
  r += texture2D(uSource, vec2(t12.x, t12.y)) * w12.x * w12.y;
  r += texture2D(uSource, vec2(t3.x, t12.y)) * w3.x * w12.y;
  r += texture2D(uSource, vec2(t0.x, t3.y)) * w0.x * w3.y;
  r += texture2D(uSource, vec2(t12.x, t3.y)) * w12.x * w3.y;
  r += texture2D(uSource, vec2(t3.x, t3.y)) * w3.x * w3.y;
  return max(r, 0.0);
}

void main() {
  vec2 v = texture2D(uVelocity, vUv).xy;
  vec2 from = vUv - uDt * v / vec2(uAspect, 1.0);
  vec4 value = uSharp ? sharp(from) : texture2D(uSource, from);
  if (uSharp) {
    vec2 edge = smoothstep(vec2(0.0), vec2(0.015), min(from, 1.0 - from));
    value *= edge.x * edge.y;
  }
  gl_FragColor = value * uKeep;
}
`

/** 沿线段加料，快速移动时不会断成一串点。 */
const SPLAT = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uTarget;
uniform vec2 uFrom, uTo;
uniform vec3 uValue;
uniform float uRadius, uAspect;
void main() {
  vec2 s = vec2(uAspect, 1.0);
  vec2 p = (vUv - uFrom) * s, d = (uTo - uFrom) * s;
  float t = clamp(dot(p, d) / max(dot(d, d), 1e-8), 0.0, 1.0);
  vec2 q = p - d * t;
  vec4 base = texture2D(uTarget, vUv);
  gl_FragColor = vec4(base.xyz + uValue * exp(-dot(q, q) / (uRadius * uRadius)), 1.0);
}
`

const FORCES = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uVelocity, uDye;
uniform vec2 uTexel;
uniform float uDt, uBuoyancy, uVorticity, uTime;
float curl(vec2 uv) {
  float l = texture2D(uVelocity, uv - vec2(uTexel.x, 0.0)).y;
  float r = texture2D(uVelocity, uv + vec2(uTexel.x, 0.0)).y;
  float b = texture2D(uVelocity, uv - vec2(0.0, uTexel.y)).x;
  float t = texture2D(uVelocity, uv + vec2(0.0, uTexel.y)).x;
  return 0.5 * (r - l - t + b);
}
void main() {
  vec2 v = texture2D(uVelocity, vUv).xy;
  vec2 dye = texture2D(uDye, vUv).xy;
  float density = min(dye.x + dye.y * 0.35, 1.5);
  float c = curl(vUv);
  vec2 grad = vec2(
    abs(curl(vUv + vec2(uTexel.x, 0.0))) - abs(curl(vUv - vec2(uTexel.x, 0.0))),
    abs(curl(vUv + vec2(0.0, uTexel.y))) - abs(curl(vUv - vec2(0.0, uTexel.y))));
  vec2 n = grad / (length(grad) + 1e-4);
  v += uDt * uVorticity * c * vec2(n.y, -n.x);
  v.y += uDt * uBuoyancy * density;
  // 房间里很弱的气流，让青烟先直后弯
  float sway = sin(vUv.y * 9.0 - uTime * 0.7) + 0.6 * sin(vUv.y * 21.0 + uTime * 1.1 + vUv.x * 5.0);
  v.x += uDt * 0.05 * sway * min(density * 4.0, 1.0);
  // 呼出的烟自己会翻卷、撕开。用旋度场推，不会凭空压缩
  vec2 q = vUv * vec2(13.0, 8.0) + vec2(0.0, -uTime * 0.5);
  vec2 churn = vec2(
    cos(q.y * 1.7 + sin(q.x * 1.3 + uTime * 0.6) * 1.5) + 0.6 * cos(q.y * 3.9 - q.x * 2.1 + uTime),
    cos(q.x * 1.9 + sin(q.y * 1.1 - uTime * 0.5) * 1.5) + 0.6 * cos(q.x * 4.3 + q.y * 1.7 - uTime * 0.8));
  v += uDt * 0.32 * min(dye.y * 1.5, 1.0) * churn;
  gl_FragColor = vec4(clamp(v, -4.0, 4.0), 0.0, 1.0);
}
`

const DIVERGENCE = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uVelocity;
uniform vec2 uTexel;
void main() {
  float l = texture2D(uVelocity, vUv - vec2(uTexel.x, 0.0)).x;
  float r = texture2D(uVelocity, vUv + vec2(uTexel.x, 0.0)).x;
  float b = texture2D(uVelocity, vUv - vec2(0.0, uTexel.y)).y;
  float t = texture2D(uVelocity, vUv + vec2(0.0, uTexel.y)).y;
  gl_FragColor = vec4(0.5 * (r - l + t - b), 0.0, 0.0, 1.0);
}
`

const PRESSURE = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uPressure, uDivergence;
uniform vec2 uTexel;
void main() {
  float l = texture2D(uPressure, vUv - vec2(uTexel.x, 0.0)).x;
  float r = texture2D(uPressure, vUv + vec2(uTexel.x, 0.0)).x;
  float b = texture2D(uPressure, vUv - vec2(0.0, uTexel.y)).x;
  float t = texture2D(uPressure, vUv + vec2(0.0, uTexel.y)).x;
  gl_FragColor = vec4((l + r + b + t - texture2D(uDivergence, vUv).x) * 0.25, 0.0, 0.0, 1.0);
}
`

const PROJECT = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uPressure, uVelocity;
uniform vec2 uTexel;
void main() {
  float l = texture2D(uPressure, vUv - vec2(uTexel.x, 0.0)).x;
  float r = texture2D(uPressure, vUv + vec2(uTexel.x, 0.0)).x;
  float b = texture2D(uPressure, vUv - vec2(0.0, uTexel.y)).x;
  float t = texture2D(uPressure, vUv + vec2(0.0, uTexel.y)).x;
  gl_FragColor = vec4(texture2D(uVelocity, vUv).xy - 0.5 * vec2(r - l, t - b), 0.0, 1.0);
}
`

const COMPOSITE = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uDye;
uniform vec2 uTexel, uThickness;
uniform float uMaxOpacity, uThinness, uShade;
float total(vec2 uv) { vec2 d = texture2D(uDye, uv).xy; return d.x + d.y; }
void main() {
  vec2 d = texture2D(uDye, vUv).xy;
  float sum = d.x + d.y;
  // 台灯在左上方：迎光一侧稍亮，烟团才有体积感
  float slope = total(vUv + vec2(uTexel.x, -uTexel.y) * 3.0) - total(vUv - vec2(uTexel.x, -uTexel.y) * 3.0);
  float exhaled = d.y / max(sum, 1e-4);
  // 呼出的烟是一片薄雾，明暗太强会像浮雕
  float light = clamp(0.94 + slope * mix(0.8, 0.22, exhaled), 0.7, 1.15);
  vec3 tint = mix(vec3(0.66, 0.73, 0.84), vec3(0.86, 0.85, 0.83), exhaled);
  // 朝灯的方向看隔着多少烟：厚的地方背光面柔和地暗下去，浓了也有层次
  vec2 toLamp = vec2(-uTexel.x, uTexel.y);
  float cover = (total(vUv + toLamp * 5.0) + total(vUv + toLamp * 12.0) + total(vUv + toLamp * 24.0)) / 3.0;
  light *= 1.0 - uShade * (1.0 - exp(-cover * 0.8));
  // 薄边和细丝保持通透，只把烟芯加浓
  float thick = dot(d, uThickness);
  thick *= thick / (thick + uThinness + 1e-4);
  float alpha = (1.0 - exp(-thick)) * uMaxOpacity;
  gl_FragColor = vec4(tint * light * alpha, alpha);
}
`

class PingPong {
  read: THREE.WebGLRenderTarget
  write: THREE.WebGLRenderTarget
  constructor(width: number, height: number) {
    const make = (): THREE.WebGLRenderTarget =>
      new THREE.WebGLRenderTarget(width, height, {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false
      })
    this.read = make()
    this.write = make()
  }
  swap(): void {
    const t = this.read
    this.read = this.write
    this.write = t
  }
  setSize(width: number, height: number): void {
    this.read.setSize(width, height)
    this.write.setSize(width, height)
  }
}

type Uniforms = Record<string, THREE.IUniform>

function pass(fragmentShader: string, uniforms: Uniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false
  })
}

export class Smoke {
  private velocity = new PingPong(4, 4)
  private dye = new PingPong(4, 4)
  private pressure = new PingPong(4, 4)
  private divergence = new THREE.WebGLRenderTarget(4, 4, {
    type: THREE.HalfFloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false
  })
  private velocityTexel = new THREE.Vector2()
  private dyeTexel = new THREE.Vector2()
  private aspect = 1
  private time = 0
  private quad = new FullScreenQuad()

  private advect = pass(ADVECT, {
    uVelocity: { value: null },
    uSource: { value: null },
    uTexel: { value: new THREE.Vector2() },
    uDt: { value: 0 },
    uAspect: { value: 1 },
    uKeep: { value: 1 },
    uSharp: { value: false }
  })
  private splat = pass(SPLAT, {
    uTarget: { value: null },
    uFrom: { value: new THREE.Vector2() },
    uTo: { value: new THREE.Vector2() },
    uValue: { value: new THREE.Vector3() },
    uRadius: { value: 0.01 },
    uAspect: { value: 1 }
  })
  private forces = pass(FORCES, {
    uVelocity: { value: null },
    uDye: { value: null },
    uTexel: { value: this.velocityTexel },
    uDt: { value: 0 },
    uBuoyancy: { value: T.smoke.buoyancy },
    uVorticity: { value: T.smoke.vorticity },
    uTime: { value: 0 }
  })
  private diverge = pass(DIVERGENCE, {
    uVelocity: { value: null },
    uTexel: { value: this.velocityTexel }
  })
  private solve = pass(PRESSURE, {
    uPressure: { value: null },
    uDivergence: { value: this.divergence.texture },
    uTexel: { value: this.velocityTexel }
  })
  private project = pass(PROJECT, {
    uPressure: { value: null },
    uVelocity: { value: null },
    uTexel: { value: this.velocityTexel }
  })
  private composite = pass(COMPOSITE, {
    uDye: { value: null },
    uTexel: { value: this.dyeTexel },
    uThickness: { value: new THREE.Vector2(T.smoke.wispThickness, T.smoke.exhaleThickness) },
    uMaxOpacity: { value: T.smoke.maxOpacity },
    uThinness: { value: T.smoke.thinness },
    uShade: { value: T.smoke.shade }
  })

  constructor(private renderer: THREE.WebGLRenderer) {
    this.composite.transparent = true
    this.composite.blending = THREE.CustomBlending
    this.composite.blendSrc = THREE.OneFactor
    this.composite.blendDst = THREE.OneMinusSrcAlphaFactor
  }

  /** 改变大小会清空已有的烟，拖动窗口时可以接受。 */
  resize(aspect: number): void {
    this.aspect = aspect
    const size = (short: number): [number, number] =>
      aspect >= 1 ? [Math.round(short * aspect), short] : [short, Math.round(short / aspect)]
    const [vw, vh] = size(T.smoke.velocityRes)
    const [dw, dh] = size(T.smoke.dyeRes)
    this.velocity.setSize(vw, vh)
    this.pressure.setSize(vw, vh)
    this.divergence.setSize(vw, vh)
    this.dye.setSize(dw, dh)
    this.velocityTexel.set(1 / vw, 1 / vh)
    this.dyeTexel.set(1 / dw, 1 / dh)
    for (const target of [this.velocity, this.pressure, this.dye]) {
      this.clear(target.read)
      this.clear(target.write)
    }
  }

  /** 加烟。青烟和呼出的烟颜色不同。 */
  addDensity(from: THREE.Vector2, to: THREE.Vector2, amount: number, radius: number, exhaled: boolean): void {
    this.addTo(this.dye, from, to, exhaled ? 0 : amount, exhaled ? amount : 0, radius)
  }

  /** 推动空气。 */
  addVelocity(from: THREE.Vector2, to: THREE.Vector2, vx: number, vy: number, radius: number): void {
    this.addTo(this.velocity, from, to, vx, vy, radius)
  }

  step(dt: number): void {
    this.time += dt
    const a = this.advect.uniforms
    a.uDt.value = dt
    a.uAspect.value = this.aspect

    a.uVelocity.value = this.velocity.read.texture
    a.uSource.value = this.velocity.read.texture
    a.uSharp.value = false
    a.uKeep.value = Math.exp(-T.smoke.velocityDamping * dt)
    this.run(this.advect, this.velocity.write)
    this.velocity.swap()

    const f = this.forces.uniforms
    f.uVelocity.value = this.velocity.read.texture
    f.uDye.value = this.dye.read.texture
    f.uDt.value = dt
    f.uTime.value = this.time
    this.run(this.forces, this.velocity.write)
    this.velocity.swap()

    this.diverge.uniforms.uVelocity.value = this.velocity.read.texture
    this.run(this.diverge, this.divergence)
    for (let i = 0; i < T.smoke.pressureIterations; i++) {
      this.solve.uniforms.uPressure.value = this.pressure.read.texture
      this.run(this.solve, this.pressure.write)
      this.pressure.swap()
    }
    this.project.uniforms.uPressure.value = this.pressure.read.texture
    this.project.uniforms.uVelocity.value = this.velocity.read.texture
    this.run(this.project, this.velocity.write)
    this.velocity.swap()

    a.uVelocity.value = this.velocity.read.texture
    a.uSource.value = this.dye.read.texture
    a.uTexel.value.copy(this.dyeTexel)
    a.uSharp.value = true
    a.uKeep.value = Math.exp(-T.smoke.dissipation * dt)
    this.run(this.advect, this.dye.write)
    this.dye.swap()
  }

  /** 叠加到当前画面上。 */
  render(): void {
    this.composite.uniforms.uDye.value = this.dye.read.texture
    this.run(this.composite, null)
  }

  private addTo(
    target: PingPong,
    from: THREE.Vector2,
    to: THREE.Vector2,
    x: number,
    y: number,
    radius: number
  ): void {
    const u = this.splat.uniforms
    u.uTarget.value = target.read.texture
    u.uFrom.value.copy(from)
    u.uTo.value.copy(to)
    u.uValue.value.set(x, y, 0)
    u.uRadius.value = radius
    u.uAspect.value = this.aspect
    this.run(this.splat, target.write)
    target.swap()
  }

  private run(material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.renderer.setRenderTarget(target)
    this.quad.material = material
    this.quad.render(this.renderer)
    this.renderer.setRenderTarget(null)
  }

  private clear(target: THREE.WebGLRenderTarget): void {
    this.renderer.setRenderTarget(target)
    this.renderer.clear(true, false, false)
    this.renderer.setRenderTarget(null)
  }
}
