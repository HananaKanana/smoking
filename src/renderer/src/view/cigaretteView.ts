import * as THREE from 'three'
import type { Cigarette } from '../sim/cigarette'
import { T } from '../tuning'
import { canvasTexture } from './textures'

const FILTER = T.filterMm / 10
const R = T.radiusCm

/** 火头和烟灰是同一个网格：根部发光，往外渐变成灰。 */
const COAL_VERT = /* glsl */ `
uniform float uLength, uRadius;
uniform vec2 uDroop;
varying vec3 vNormalW;
varying vec3 vLocal;
float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
void main() {
  float along = position.y * uLength;
  float fromTip = uLength - along;
  float taper = mix(0.62, 1.0, smoothstep(0.0, 0.28, fromTip));
  vec3 p = vec3(position.x * uRadius, along, position.z * uRadius);
  float bump = noise(vec3(position.xz * 2.2, along * 5.0)) - 0.5;
  p.xz *= taper * (0.94 + bump * 0.2 * smoothstep(0.0, 0.3, along));
  // 灰长了撑不住，越往末端垂得越多
  p.xz += uDroop * along * along;
  vLocal = vec3(position.xz, along);
  vNormalW = normalize(mat3(modelMatrix) * (normal + vec3(bump, 0.0, -bump) * 0.6));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`

const COAL_FRAG = /* glsl */ `
uniform float uHeat, uTime, uLit;
varying vec3 vNormalW;
varying vec3 vLocal;
float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
void main() {
  float n = noise(vLocal * vec3(7.0, 7.0, 11.0)) * 0.65 + noise(vLocal * vec3(19.0, 19.0, 26.0)) * 0.35;
  float light = 0.28 + 0.8 * max(dot(normalize(vNormalW), normalize(vec3(-0.45, 0.85, -0.25))), 0.0);
  vec3 ash = mix(vec3(0.10, 0.095, 0.09), vec3(0.62, 0.61, 0.59), smoothstep(0.2, 0.72, n));
  ash = mix(vec3(0.03, 0.025, 0.02), ash, smoothstep(0.0, 0.16, vLocal.z)) * light;

  // 吸得越用力，红光沿着烟灰的裂纹蔓延得越远
  float reach = 0.1 + 0.42 * uHeat;
  float glow = (1.0 - smoothstep(0.0, reach, vLocal.z)) * uHeat;
  float flicker = 0.9 + 0.1 * sin(uTime * 9.0 + n * 20.0);
  float cracks = 1.0 - smoothstep(0.15, 0.75 - 0.5 * uHeat + 0.05, n);
  float e = glow * mix(cracks, 1.0, uHeat * 0.6) * flicker * uLit;
  vec3 hot = mix(vec3(0.9, 0.07, 0.01), vec3(1.0, 0.55, 0.12), clamp(e * 1.1, 0.0, 1.0));
  gl_FragColor = vec4(ash + hot * e * 4.5, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

const corkMap = canvasTexture(256, 128, (g, w, h) => {
  g.fillStyle = '#c98f4e'
  g.fillRect(0, 0, w, h)
  for (let i = 0; i < 420; i++) {
    g.fillStyle = Math.random() > 0.5 ? 'rgba(240,196,128,.35)' : 'rgba(120,70,28,.3)'
    g.beginPath()
    g.ellipse(Math.random() * w, Math.random() * h, 1 + Math.random() * 4, 0.6 + Math.random() * 1.6, Math.random() * 3, 0, 7)
    g.fill()
  }
})

const paperMap = canvasTexture(64, 512, (g, w, h) => {
  g.fillStyle = '#f4f1ea'
  g.fillRect(0, 0, w, h)
  g.fillStyle = 'rgba(150,140,125,.13)'
  for (let y = 0; y < h; y += 6) g.fillRect(0, y, w, 1)
})

const tobaccoMap = canvasTexture(128, 128, (g, w, h) => {
  g.fillStyle = '#5b3515'
  g.fillRect(0, 0, w, h)
  for (let i = 0; i < 260; i++) {
    g.strokeStyle = ['#8a5a2a', '#3a200c', '#a8743a', '#6d4420'][i % 4]
    g.lineWidth = 1 + Math.random() * 3
    const x = Math.random() * w
    const y = Math.random() * h
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(x + (Math.random() - 0.5) * 26, y + (Math.random() - 0.5) * 26)
    g.stroke()
  }
})

const charMap = canvasTexture(256, 32, (g, w, h) => {
  g.clearRect(0, 0, w, h)
  for (let x = 0; x < w; x++) {
    // 首尾相接的不规则焦边
    const a = (x / w) * Math.PI * 2
    const edge = h * (0.45 + 0.13 * Math.sin(a * 3) + 0.09 * Math.sin(a * 7 + 1) + 0.06 * Math.sin(a * 17))
    const fade = g.createLinearGradient(0, 0, 0, edge + 9)
    fade.addColorStop(0, 'rgba(14,9,6,1)')
    fade.addColorStop(0.55, 'rgba(40,22,10,.95)')
    fade.addColorStop(1, 'rgba(150,100,50,0)')
    g.fillStyle = fade
    g.fillRect(x, 0, 1, h)
  }
})

/** 纸边正在烧的那一圈：贴着火头最亮，参差不齐 */
const burningMap = canvasTexture(256, 32, (g, w, h) => {
  g.fillStyle = '#000'
  g.fillRect(0, 0, w, h)
  for (let x = 0; x < w; x++) {
    const a = (x / w) * Math.PI * 2
    const edge = h * (0.26 + 0.09 * Math.sin(a * 3) + 0.06 * Math.sin(a * 8 + 2) + 0.04 * Math.sin(a * 19))
    const fade = g.createLinearGradient(0, 0, 0, edge)
    fade.addColorStop(0, '#ff7a22')
    fade.addColorStop(0.6, '#d42a06')
    fade.addColorStop(1, '#000')
    g.fillStyle = fade
    g.fillRect(x, 0, 1, edge)
  }
})

export const filterMaterial = new THREE.MeshStandardMaterial({ map: corkMap, roughness: 0.75 })
export const filterEndMaterial = new THREE.MeshStandardMaterial({ color: 0xe9e2d0, roughness: 1 })
const paperMaterial = new THREE.MeshStandardMaterial({ map: paperMap, roughness: 0.88 })

const brokenMaterial = new THREE.MeshStandardMaterial({ map: tobaccoMap, roughness: 1 })

/** 焦边平时多宽（cm） */
const CHAR = 0.34

type CoalUniforms = ReturnType<typeof coalUniforms>

function coalUniforms(length: number) {
  return {
    uLength: { value: length },
    uRadius: { value: R },
    uHeat: { value: 0 },
    uTime: { value: 0 },
    uLit: { value: 1 },
    uDroop: { value: new THREE.Vector2() }
  }
}

function coalMesh(uniforms: CoalUniforms): THREE.Mesh {
  return new THREE.Mesh(
    new THREE.CylinderGeometry(1, 1, 1, 36, 48).translate(0, 0.5, 0),
    new THREE.ShaderMaterial({ vertexShader: COAL_VERT, fragmentShader: COAL_FRAG, uniforms })
  )
}

/** 断下来的一整截灰，和烟头上的一个样子，原点在中点。 */
export function createAshPiece(length: number): THREE.Group {
  const mesh = coalMesh(coalUniforms(length))
  mesh.position.y = -length / 2
  mesh.frustumCulled = false
  return new THREE.Group().add(mesh)
}

export class CigaretteView {
  readonly root = new THREE.Group()
  private paper: THREE.Mesh
  private tobacco: THREE.Mesh
  private char: THREE.Mesh
  private coal: THREE.Mesh
  private charMaterial = new THREE.MeshStandardMaterial({
    map: charMap,
    emissiveMap: burningMap,
    emissive: 0xffffff,
    emissiveIntensity: 0,
    transparent: true,
    roughness: 1
  })
  private coalUniforms = coalUniforms(0.1)
  /** 灰往哪边垂、垂多少（烟自己的坐标） */
  private droop = new THREE.Vector2()
  private burnLine = FILTER
  private ashCm = 0

  constructor() {
    const filter = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.015, R * 1.015, FILTER, 40), [
      filterMaterial,
      filterEndMaterial,
      filterEndMaterial
    ])
    filter.position.y = FILTER / 2
    this.paper = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 1, 40, 1, true), paperMaterial)
    this.tobacco = new THREE.Mesh(
      new THREE.CircleGeometry(R * 0.97, 32).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ map: tobaccoMap, roughness: 1 })
    )
    this.char = new THREE.Mesh(
      new THREE.CylinderGeometry(R * 1.008, R * 1.012, CHAR, 40, 1, true),
      this.charMaterial
    )
    // 每支的焦边朝向都不一样
    this.char.rotation.y = Math.random() * Math.PI * 2
    this.coal = coalMesh(this.coalUniforms)
    this.coal.frustumCulled = false
    for (const mesh of [filter, this.paper]) {
      mesh.castShadow = true
      mesh.receiveShadow = true
    }
    this.root.add(filter, this.paper, this.tobacco, this.char, this.coal)
  }

  /** 滤嘴到烟灰末端的长度。 */
  get length(): number {
    return this.burnLine + this.ashCm
  }

  /** gravity：灰往哪个方向垂（世界坐标）；平放在桌面上有托着，传 null。 */
  update(cigarette: Cigarette, time: number, gravity: THREE.Vector3 | null = null): void {
    const paperCm = Math.max(0.02, cigarette.remainingMm / 10)
    this.burnLine = FILTER + paperCm
    this.ashCm = cigarette.ashMm / 10

    this.paper.scale.y = paperCm
    this.paper.position.y = FILTER + paperCm / 2
    this.tobacco.position.y = this.burnLine

    const touched = cigarette.state !== 'fresh' || cigarette.singed
    this.tobacco.visible = !touched
    this.char.visible = touched
    // 用力吸时，焦边往滤嘴这头爬，纸边烧得发红
    const reach = 1 + 0.9 * cigarette.draw
    this.char.scale.y = reach
    this.char.position.y = this.burnLine + 0.01 - (CHAR / 2) * reach
    this.charMaterial.emissiveIntensity = cigarette.state === 'dead' ? 0 : 5 * Math.max(0, cigarette.heat) ** 1.5
    this.coal.visible = touched
    this.coal.position.y = this.burnLine - 0.03
    this.coalUniforms.uLength.value = Math.max(0.14, this.ashCm + 0.03)
    this.coalUniforms.uHeat.value = cigarette.heat
    this.coalUniforms.uLit.value = cigarette.state === 'dead' ? 0 : 1
    this.coalUniforms.uTime.value = time

    const sag = new THREE.Vector2()
    if (gravity) {
      const local = gravity.clone().applyQuaternion(this.root.quaternion.clone().invert())
      sag.set(local.x, local.z).multiplyScalar(T.ashDroop * THREE.MathUtils.smoothstep(cigarette.ashMm, T.ashDroopMm, T.ashHeldMaxMm))
    }
    this.droop.lerp(sag, 0.2)
    this.coalUniforms.uDroop.value.copy(this.droop)
  }

  ember(target: THREE.Vector3): THREE.Vector3 {
    return this.root.localToWorld(target.set(0, this.burnLine + 0.06, 0))
  }

  tip(target: THREE.Vector3): THREE.Vector3 {
    const sag = this.ashCm ** 2
    return this.root.localToWorld(target.set(this.droop.x * sag, this.length, this.droop.y * sag))
  }

  dispose(): void {
    this.root.removeFromParent()
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose()
    })
    for (const mesh of [this.tobacco, this.char, this.coal]) (mesh.material as THREE.Material).dispose()
  }
}

/** 折断的两截，原点各在自己的中点，+Y 朝烟头。 */
export function createHalves(): { root: THREE.Group; middle: number }[] {
  const paper = (length: number): THREE.Mesh =>
    new THREE.Mesh(new THREE.CylinderGeometry(R, R, length, 24), [paperMaterial, brokenMaterial, brokenMaterial])
  const front = new THREE.Group()
  front.add(paper(3.1))
  const back = new THREE.Group()
  const stub = paper(2.6)
  stub.position.y = FILTER / 2
  const filter = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.015, R * 1.015, FILTER, 24), [
    filterMaterial,
    filterEndMaterial,
    filterEndMaterial
  ])
  filter.position.y = -1.3
  back.add(stub, filter)
  for (const half of [front, back]) half.traverse((o) => (o.castShadow = true))
  return [
    { root: back, middle: 2.65 },
    { root: front, middle: 6.85 }
  ]
}

/** 掐灭后留在烟灰缸里的烟头：烟纸压皱，末端焦黑。原点在焦黑的一端，+Y 指向滤嘴。 */
export function createButt(remainingMm: number): { root: THREE.Group; length: number } {
  const root = new THREE.Group()
  const paperCm = Math.max(0.3, (remainingMm / 10) * 0.72)
  const geometry = new THREE.CylinderGeometry(R, R, paperCm, 20, 14, false)
  const p = geometry.attributes.position as THREE.BufferAttribute
  const colors = new Float32Array(p.count * 3)
  const phase = Math.random() * 6
  for (let i = 0; i < p.count; i++) {
    const up = p.getY(i) / paperCm + 0.5
    const crush = (1 - up) ** 1.4
    const a = Math.atan2(p.getZ(i), p.getX(i))
    const fold = 1 - crush * (0.22 + 0.2 * Math.sin(a * 3 + up * 16 + phase))
    p.setX(i, p.getX(i) * fold * (1 + crush * 0.25) + Math.sin(up * 9 + phase) * 0.07 * crush)
    p.setZ(i, p.getZ(i) * fold * (1 - crush * 0.3))
    const char = THREE.MathUtils.smoothstep(up * paperCm, 0.08, 0.42)
    colors.set([0.03 + 0.9 * char, 0.025 + 0.88 * char, 0.02 + 0.82 * char], i * 3)
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  const paper = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }))
  paper.position.y = paperCm / 2
  const filter = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.015, R * 1.015, FILTER, 28), [
    filterMaterial,
    filterEndMaterial,
    filterEndMaterial
  ])
  filter.position.y = paperCm + FILTER / 2
  for (const mesh of [paper, filter]) {
    mesh.castShadow = true
    mesh.receiveShadow = true
  }
  root.add(paper, filter)
  return { root, length: paperCm + FILTER }
}
