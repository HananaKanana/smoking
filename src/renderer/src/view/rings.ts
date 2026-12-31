import * as THREE from 'three'
import { T } from '../tuning'

const VERT = /* glsl */ `
varying vec2 vP;
void main() { vP = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`
const NOISE = /* glsl */ `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) { return noise(p) * 0.6 + noise(p * 2.3 + 7.1) * 0.4; }
`

const RING_FRAG = /* glsl */ `
varying vec2 vP;
uniform float uTime, uSeed, uAlpha;
${NOISE}
void main() {
  float angle = atan(vP.y, vP.x);
  vec2 around = vec2(cos(angle), sin(angle));
  float n = fbm(around * 2.2 + vec2(uSeed, uTime * 1.2));
  float d = abs(length(vP) - 0.68 - (n - 0.5) * 0.1);
  float a = exp(-d * d * 90.0) * min(0.4 + n, 1.0) * uAlpha;
  vec3 color = mix(vec3(0.66, 0.69, 0.75), vec3(0.93, 0.93, 0.92), smoothstep(-0.7, 0.7, vP.y - vP.x));
  gl_FragColor = vec4(color * a, a);
}
`

interface Ring {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  /** 像素，y 向下 */
  at: THREE.Vector2
  velocity: THREE.Vector2
  radiusCm: number
  age: number
  lifeS: number
  /** 0 = 正对着看，1 = 斜着看成椭圆 */
  tilt: number
  /** 正追着哪个烟圈，要从它中间穿过去 */
  chasing: Ring | null
  /** 正被后面的追着 */
  chased: boolean
  alive: boolean
}

/** 吐出来的烟圈。直接画在屏幕坐标上，叠在最上层。 */
export class Rings {
  private scene = new THREE.Scene()
  private camera = new THREE.OrthographicCamera(0, 1, 0, 1, -10, 10)
  private rings: Ring[] = []
  private time = 0

  constructor() {
    const geometry = new THREE.PlaneGeometry(2, 2)
    for (let i = 0; i < 8; i++) {
      const material = new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: RING_FRAG,
        uniforms: { uTime: { value: 0 }, uSeed: { value: Math.random() * 50 }, uAlpha: { value: 0 } },
        transparent: true,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor
      })
      const mesh = new THREE.Mesh(geometry, material)
      mesh.visible = false
      mesh.frustumCulled = false
      this.scene.add(mesh)
      this.rings.push({
        mesh,
        at: new THREE.Vector2(),
        velocity: new THREE.Vector2(),
        radiusCm: 1,
        age: 0,
        lifeS: 0,
        tilt: 0,
        chasing: null,
        chased: false,
        alive: false
      })
    }
  }

  get busy(): boolean {
    return this.rings.some((ring) => ring.alive)
  }

  resize(width: number, height: number): void {
    Object.assign(this.camera, { right: width, bottom: height })
    this.camera.updateProjectionMatrix()
  }

  /** 从 from 往上吐一个，每个方向略有不同。前面还有烟圈就去追它。 */
  blow(from: THREE.Vector2, scale: number): void {
    const ring = this.rings.find((r) => !r.alive)
    if (!ring) return
    const front = this.rings.filter((r) => r.alive).sort((a, b) => a.age - b.age)[0] ?? null
    ring.at.copy(from)
    ring.velocity.set((Math.random() - 0.6) * 0.5, -1).setLength(T.ring.speed * scale)
    ring.radiusCm = 1.2
    ring.age = 0
    ring.lifeS = T.ring.lifeS
    ring.tilt = 0
    ring.chasing = front
    ring.chased = false
    ring.alive = true
    if (front) {
      // 留够时间追上、穿过去、再飘一会儿
      front.chased = true
      front.lifeS = Math.max(front.lifeS, front.age + 2.4)
      ring.lifeS += 0.6
    }
  }

  /** 返回这一帧有没有烟圈从另一个中间穿过去。 */
  update(dt: number, scale: number): boolean {
    this.time += dt
    let passed = false
    for (const ring of this.rings) {
      if (ring.alive && ring.chasing && this.chase(ring, ring.chasing, dt, scale)) passed = true
    }
    for (const ring of this.rings) {
      if (ring.alive) {
        ring.age += dt
        // 追的时候收紧，被追的胀开
        if (ring.chasing) ring.radiusCm += (1.35 - ring.radiusCm) * Math.min(1, dt * 5)
        else ring.radiusCm += dt * (ring.chased && ring.radiusCm < 4.2 ? 3.2 : 1.7)
        const tilted = ring.chasing || ring.chased ? 1 : 0
        ring.tilt += (tilted - ring.tilt) * Math.min(1, dt * 4)
        ring.velocity.multiplyScalar(Math.exp(-0.5 * dt))
        ring.at.addScaledVector(ring.velocity, dt)
        if (ring.age > ring.lifeS) ring.alive = false
      }
      ring.mesh.visible = ring.alive
      if (!ring.alive) continue
      // 镜头 y 向下，贴图翻回来
      const size = ring.radiusCm * scale * 1.5
      ring.mesh.position.set(ring.at.x, ring.at.y, 0)
      ring.mesh.scale.set(size, -size * (1 - 0.45 * ring.tilt), 1)
      const u = ring.mesh.material.uniforms
      u.uTime.value = this.time
      u.uAlpha.value = Math.min(1, ring.age * 12) * (1 - (ring.age / ring.lifeS) ** 2)
    }
    return passed
  }

  /** 后一个对准前一个追上去。返回 true 表示刚好穿过。 */
  private chase(ring: Ring, front: Ring, dt: number, scale: number): boolean {
    if (!front.alive) {
      ring.chasing = null
      return false
    }
    front.velocity.multiplyScalar(Math.exp(-1.2 * dt))
    const gap = front.at.clone().sub(ring.at)
    const wide = front.radiusCm > T.ring.passRadius
    // 前一个还没胀开就先跟着，不急着穿
    const speed = (wide ? T.ring.chaseSpeed * scale : Math.min(front.velocity.length(), T.ring.speed * scale))
    if (wide && gap.length() <= speed * dt * 1.5) {
      ring.velocity.set(ring.velocity.x * 0.3, -speed * 0.8)
      ring.chasing = null
      front.chased = false
      return true
    }
    if (gap.lengthSq() > 1) {
      ring.velocity.lerp(gap.setLength(speed), Math.min(1, dt * 9))
    }
    return false
  }

  render(renderer: THREE.WebGLRenderer): void {
    if (this.busy) renderer.render(this.scene, this.camera)
  }
}
