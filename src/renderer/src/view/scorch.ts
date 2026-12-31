import * as THREE from 'three'
import { T } from '../tuning'

const VERT = /* glsl */ `
varying vec2 vP;
varying vec2 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vP = position.xz * 2.0;
  vWorld = world.xz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`

const FRAG = /* glsl */ `
varying vec2 vP;
varying vec2 vWorld;
uniform float uHot, uLeft, uTime;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  // 花纹按桌面位置取，相邻的焦痕叠在一起边缘对得上
  float rough = noise(vWorld * 2.6) * 0.6 + noise(vWorld * 7.0) * 0.28 + noise(vWorld * 19.0) * 0.12;
  float d = length(vP) + (rough - 0.5) * 0.42;
  // 恢复时从外往里缩
  float edge = 0.56 * mix(0.35, 1.0, uLeft);
  float black = 1.0 - smoothstep(edge - 0.1, edge + 0.03, d);
  float brown = (1.0 - smoothstep(edge, edge + 0.32, d)) * 0.62;
  float fade = smoothstep(0.0, 0.5, uLeft) * (1.0 - smoothstep(0.88, 1.0, length(vP)));

  vec3 char = mix(vec3(0.012, 0.010, 0.009), vec3(0.075, 0.068, 0.062), smoothstep(0.55, 0.8, noise(vWorld * 11.0)));
  vec3 color = mix(vec3(0.13, 0.062, 0.02), char, black);
  float a = max(black * 0.96, brown) * fade;

  // 正烧着时，焦痕边上有一圈断断续续的火线
  float line = exp(-pow((d - edge) / 0.035, 2.0)) * smoothstep(0.42, 0.7, noise(vWorld * 5.0 + uTime * 0.35));
  vec3 glow = vec3(1.0, 0.34, 0.06) * line * uHot * fade;
  gl_FragColor = vec4(min(color * a + glow, 1.0), max(a, max(glow.r, glow.g)));
}
`

interface Mark {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  /** 被烫了多少秒，决定焦痕多大 */
  heatedS: number
  /** 还亮着火线的程度 0..1 */
  hot: number
  /** 1 = 完整的焦痕，0 = 长好了 */
  left: number
  /** 最后一次被烫是什么时候（performance.now） */
  at: number
}

/** 烟直接放在桌面上烫出来的焦痕。过一阵自己长好，也可以用手擦掉。 */
export class Scorch {
  readonly root = new THREE.Group()
  private marks: Mark[] = []
  private time = 0

  constructor() {
    const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
    for (let i = 0; i < 24; i++) {
      const material = new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: { uHot: { value: 0 }, uLeft: { value: 0 }, uTime: { value: 0 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor
      })
      const mesh = new THREE.Mesh(geometry, material)
      mesh.position.y = 0.015
      mesh.renderOrder = -1
      mesh.visible = false
      this.root.add(mesh)
      this.marks.push({ mesh, heatedS: 0, hot: 0, left: 0, at: 0 })
    }
  }

  /** 火头在 at 上方烫了 seconds 秒。 */
  heat(at: THREE.Vector3, seconds: number): void {
    const gap = (mark: Mark): number => Math.hypot(mark.mesh.position.x - at.x, mark.mesh.position.z - at.z)
    let mark = this.marks.filter((m) => m.left > 0 && gap(m) < T.scorch.stepCm).sort((a, b) => gap(a) - gap(b))[0]
    if (!mark) {
      // 用空着的；都占满了就用最早的那块
      mark = this.marks.find((m) => m.left <= 0) ?? [...this.marks].sort((a, b) => a.at - b.at)[0]
      mark.mesh.position.set(at.x, 0.015, at.z)
      mark.heatedS = 0
      mark.hot = 0
      mark.left = 1
    }
    mark.heatedS += seconds
    mark.left = Math.min(1, mark.left + seconds * 0.5)
    mark.hot = Math.min(1, mark.hot + seconds * 0.8)
    mark.at = performance.now()
  }

  update(dt: number): void {
    this.time += dt
    const now = performance.now()
    for (const mark of this.marks) {
      if (mark.left > 0) {
        const idle = (now - mark.at) / 1000
        if (idle > 0.2) mark.hot *= Math.exp(-dt * 1.2)
        if (idle > T.scorch.healAfterS) mark.left -= dt / T.scorch.healS
      }
      mark.mesh.visible = mark.left > 0
      if (!mark.mesh.visible) continue
      mark.mesh.scale.setScalar(Scorch.radius(mark) * 2)
      const { uHot, uLeft, uTime } = mark.mesh.material.uniforms
      uHot.value = mark.hot
      uLeft.value = mark.left
      uTime.value = this.time
    }
  }

  /** 火线还亮着，或正在长好。等着的时候不算，画面可以停。 */
  get busy(): boolean {
    const now = performance.now()
    return this.marks.some((m) => m.left > 0 && (m.hot > 0.02 || now - m.at > T.scorch.healAfterS * 1000))
  }

  near(at: THREE.Vector3): boolean {
    return this.marks.some((m) => m.left > 0 && this.distance(m, at, at) < Scorch.radius(m) * 0.7)
  }

  /** 手从 from 擦到 to，来回擦几下就没了。返回有没有擦到。 */
  wipe(from: THREE.Vector3, to: THREE.Vector3): boolean {
    const travel = from.distanceTo(to)
    let touched = false
    for (const mark of this.marks) {
      if (mark.left <= 0 || this.distance(mark, from, to) > Scorch.radius(mark) * 0.6 + 1) continue
      // 一下子划过很远，也只算蹭过焦痕这么宽
      mark.left -= Math.min(travel, Scorch.radius(mark) * 2) / T.scorch.wipeCm
      touched = true
    }
    return touched
  }

  /** 全部马上开始长好。 */
  heal(): void {
    for (const mark of this.marks) mark.at = -Infinity
  }

  private distance(mark: Mark, from: THREE.Vector3, to: THREE.Vector3): number {
    const p = mark.mesh.position.clone().setY(0)
    const line = new THREE.Line3(from.clone().setY(0), to.clone().setY(0))
    return line.closestPointToPoint(p, true, new THREE.Vector3()).distanceTo(p)
  }

  /** 刚放下时长得快，越往后越慢。 */
  private static radius(mark: Mark): number {
    return 0.25 + T.scorch.radiusCm * (1 - Math.exp(-mark.heatedS / T.scorch.growS))
  }
}
