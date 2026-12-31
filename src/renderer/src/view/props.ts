import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type { TrayStyle } from '../../../shared/bridge'
import { T } from '../tuning'
import { filterEndMaterial, filterMaterial } from './cigaretteView'
import { cap, wrap } from './shell'
import { canvasTexture } from './textures'

function shadowed<M extends THREE.Mesh>(mesh: M): M {
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

/** 看不见的桌面，只接影子。不写深度，免得挡住物件。 */
export function createShadowCatcher(): THREE.Mesh {
  const catcher = new THREE.Mesh(
    new THREE.PlaneGeometry(1200, 1200).rotateX(-Math.PI / 2),
    new THREE.ShadowMaterial({ opacity: 0.32, depthWrite: false })
  )
  catcher.receiveShadow = true
  return catcher
}

export interface Pose {
  /** 滤嘴末端的位置 */
  position: THREE.Vector3
  /** 从滤嘴指向烟头 */
  direction: THREE.Vector3
}

type Profile = [number, number][]

/** 缸内到缸沿的剖面（半径，高度），所有样式共用 */
const TRAY_INSIDE: Profile = [
  [0, 0.35], [3.9, 0.35], [4.4, 0.7], [4.65, 1.5], [4.78, 2.1], [4.95, 2.5], [5.1, 2.6], [5.35, 2.6]
]
const ROUNDED: Profile = [[5.6, 2.6], [5.8, 2.5], [5.95, 2.1], [6, 1.4], [6, 0.3], [5.8, 0]]

interface TrayLook {
  /** 缸沿往外、往下的剖面 */
  outer: Profile
  /** 按位置上色 */
  paint: (color: THREE.Color, radius: number, y: number) => unknown
  material: () => THREE.MeshPhysicalMaterial
}

const glaze = (parameters: THREE.MeshPhysicalMaterialParameters): THREE.MeshPhysicalMaterial =>
  new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide, vertexColors: true, ...parameters })

const TRAY_LOOKS: Record<TrayStyle, TrayLook> = {
  ceramic: {
    outer: ROUNDED,
    paint: (color) => color.set(0x24423f),
    material: () => glaze({ roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.12 })
  },
  celadon: {
    outer: ROUNDED,
    // 釉往低处积，缸底深、缸沿薄
    paint: (color, _radius, y) => {
      color.set(0x5f978d).lerp(new THREE.Color(0xc3dacd), THREE.MathUtils.smoothstep(y, 0.3, 2.6))
    },
    material: () => glaze({ roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.08 })
  },
  black: {
    outer: ROUNDED,
    paint: (color, radius, y) => {
      color.set(radius > 5.05 && y > 2.55 ? 0xd0a04e : 0x15161a)
    },
    material: () => glaze({ roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.06 })
  },
  steel: {
    outer: [[5.6, 2.6], [5.75, 2.5], [5.65, 2.1], [5.3, 1.2], [5, 0.3], [4.8, 0]],
    paint: (color) => color.set(0xe4e6e8),
    material: () => glaze({ metalness: 1, roughness: 0.27 })
  },
  porcelain: {
    outer: ROUNDED,
    paint: (color, radius, y) => {
      color.set(radius > 5 && y > 2.45 ? 0x1d3f8a : 0xf0eee8)
    },
    material: () => glaze({ roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.06 })
  }
}

export class Ashtray {
  readonly root = new THREE.Group()
  static readonly rimY = 2.6
  static readonly floorY = 0.35
  static readonly bodyRadius = 6.2
  private static readonly notches = [0.55, 2.6, -1.5]
  private static readonly notchRadius = 0.48

  private body: THREE.Mesh | null = null
  /** 没熏黄时的颜色，和每个点容易积焦油的程度 */
  private clean = new Float32Array(0)
  private tar = new Float32Array(0)
  private stain = 0
  /** 缸周围桌面上淡淡的一圈黄 */
  private halo = new THREE.Mesh(
    new THREE.PlaneGeometry(30, 30).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      map: canvasTexture(256, 256, (g, w, h) => {
        const gradient = g.createRadialGradient(w / 2, h / 2, w * 0.18, w / 2, h / 2, w / 2)
        gradient.addColorStop(0, 'rgba(176,124,48,1)')
        gradient.addColorStop(0.35, 'rgba(182,134,58,.45)')
        gradient.addColorStop(1, 'rgba(190,146,70,0)')
        g.fillStyle = gradient
        g.fillRect(0, 0, w, h)
      }),
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      opacity: 0
    })
  )

  constructor() {
    this.halo.position.y = 0.01
    this.halo.renderOrder = -1
    this.root.add(this.halo)
    this.setStyle('ceramic')
  }

  /** 只换外观。缸底、缸沿、缺口的尺寸都一样，里面的烟头和烟灰不受影响。 */
  setStyle(style: TrayStyle): void {
    if (this.body) {
      this.body.removeFromParent()
      this.body.geometry.dispose()
      ;(this.body.material as THREE.Material).dispose()
    }
    const { outer, paint, material } = TRAY_LOOKS[style]
    const geometry = new THREE.LatheGeometry([...TRAY_INSIDE, ...outer, [0, 0]].map(([x, y]) => new THREE.Vector2(x, y)), 288)
    const p = geometry.attributes.position as THREE.BufferAttribute
    const colors = new Float32Array(p.count * 3)
    this.tar = new Float32Array(p.count)
    const color = new THREE.Color()
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i)
      const z = p.getZ(i)
      const r = Math.hypot(x, z)
      color.set(0xffffff)
      paint(color, r, p.getY(i))
      colors.set([color.r, color.g, color.b], i * 3)
      this.tar[i] = Ashtray.tarAt(r, p.getY(i), Math.atan2(z, x))
      if (r < 4.6 || p.getY(i) < 1.45) continue
      for (const a of Ashtray.notches) {
        const along = x * Math.cos(a) + z * Math.sin(a)
        const across = Math.abs(-x * Math.sin(a) + z * Math.cos(a))
        if (along <= 0 || across >= Ashtray.notchRadius) continue
        const depth = Math.sqrt(Ashtray.notchRadius ** 2 - across ** 2) * 1.1
        p.setY(i, Math.min(p.getY(i), Ashtray.rimY - depth))
      }
    }
    this.clean = colors
    geometry.setAttribute('color', new THREE.BufferAttribute(colors.slice(), 3))
    geometry.computeVertexNormals()
    this.body = shadowed(new THREE.Mesh(geometry, material()))
    this.root.add(this.body)
    this.paintStain()
  }

  /** 熏黄到什么程度 0..1。 */
  setStain(stain: number): void {
    if (Math.abs(stain - this.stain) < 0.004) return
    this.stain = stain
    this.paintStain()
  }

  /** 往前倾倒 0..1，只动缸本身。 */
  setTilt(tilt: number): void {
    if (this.body) this.body.rotation.x = tilt * 0.95
  }

  private paintStain(): void {
    ;(this.halo.material as THREE.MeshBasicMaterial).opacity = this.stain * 0.2
    this.halo.visible = this.stain > 0.02
    if (!this.body) return
    const color = this.body.geometry.attributes.color as THREE.BufferAttribute
    const tar = new THREE.Color(0x8f5f1e)
    const c = new THREE.Color()
    for (let i = 0; i < this.tar.length; i++) {
      c.fromArray(this.clean, i * 3).lerp(tar, this.tar[i] * this.stain * 0.62)
      color.setXYZ(i, c.r, c.g, c.b)
    }
    color.needsUpdate = true
  }

  /** 焦油多积在内壁和搁烟的缺口，外壁几乎没有；沿圆周深浅不匀。 */
  private static tarAt(radius: number, y: number, angle: number): number {
    if (radius < 0.01) return 0.55
    if (radius > 5.7) return 0.06
    const uneven = 0.8 + 0.13 * Math.sin(angle * 3 + 1) + 0.07 * Math.sin(angle * 7 + 2.3)
    if (y < 0.5) return 0.55 + (uneven - 0.8) * 0.6
    const nearNotch = Math.max(...Ashtray.notches.map((a) => Math.exp(-((Math.atan2(Math.sin(angle - a), Math.cos(angle - a)) / 0.22) ** 2))))
    const base = radius > 5 ? 0.3 : 0.85
    return Math.min(1, base * uneven + nearNotch * 0.6)
  }

  get center(): THREE.Vector3 {
    return this.root.position
  }

  /** 离 point 最近的缺口的角度。给了 current 就偏向不换。 */
  nearestNotch(point: THREE.Vector3, current: number | null = null): number {
    const angle = Math.atan2(point.z - this.center.z, point.x - this.center.x)
    const distance = (a: number): number => 
      Math.abs(Math.atan2(Math.sin(angle - a), Math.cos(angle - a))) - (a === current ? T.tray.notchStickiness : 0)
    return [...Ashtray.notches].sort((m, n) => distance(m) - distance(n))[0]
  }

  /** 烟搁在某个缺口上的姿势。 */
  restPose(notch: number): Pose {
    const out = new THREE.Vector3(Math.cos(notch), 0, Math.sin(notch))
    const slope = 0.07
    const y = Ashtray.rimY - Ashtray.notchRadius * 1.1 + T.radiusCm + (8 - 5.5) * slope
    return {
      position: this.center.clone().addScaledVector(out, 8).setY(y),
      direction: out.multiplyScalar(-1).setY(-slope).normalize()
    }
  }
}

/** 印刷用的颜色。同一幅图画两遍：一遍是颜色，一遍标出哪里是烫金 */
interface Inks {
  /** 底色，从上到下 */
  sky: [string, string]
  /** 由远到近的几层山 */
  hills: string[]
  seam: string
  /** 折边磨出来的浅色 */
  wear: string
  gold: string | CanvasGradient
}
const PACK = {
  width: 5.6,
  depth: 2.4,
  height: 8.7,
  /** 卡纸折出来的棱，几乎是直角 */
  edge: 0.05,
  /** 盒盖切口：正面低、背面（折页处）高，侧面是斜的 */
  cutFront: 6.1,
  cutBack: 7.1
}
/** 绕盒子一圈的长度 */
const PACK_AROUND = 2 * (PACK.width + PACK.depth) - 8 * PACK.edge + 2 * Math.PI * PACK.edge

/** 盒身和盒盖共用一幅绕盒一圈的图，合上时图案连着：月亮、烟、一圈连绵的山。 */
function paintPack(g: CanvasRenderingContext2D, w: number, h: number, cm: number, inks: Inks): void {
  const { sky, hills, seam, wear, gold } = inks
  const y = (height: number): number => (PACK.height - height) * cm
  const serif = '"Songti SC", "STSong", "SimSun", serif'
  const sans = '"PingFang SC", "Heiti SC", "Microsoft YaHei", "SimHei", sans-serif'
  const backdrop = g.createLinearGradient(0, 0, 0, h)
  backdrop.addColorStop(0, sky[0])
  backdrop.addColorStop(0.65, sky[1])
  g.fillStyle = backdrop
  g.fillRect(0, 0, w, h)
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.lineCap = 'round'
  g.lineJoin = 'round'

  // 月亮在山后面，正面背面各一个
  const faces = [w / 2, 0, w]
  for (const x of faces) {
    g.fillStyle = gold
    g.beginPath()
    g.arc(x + 1.05 * cm, y(5.05), 0.62 * cm, 0, Math.PI * 2)
    g.fill()
  }

  // 山：周期函数绕盒一圈，首尾相接；山脊描一道金线
  const ridge = (layer: number, x: number): number => {
    const a = (x / w) * Math.PI * 2
    const p = layer * 2.1
    const peaks = Math.abs(Math.sin(a * 3 + p)) * 0.62 + Math.abs(Math.sin(a * 7 + p * 1.7)) * 0.3
    return 4.55 - layer * 0.52 + peaks + Math.sin(a * 17 + p) * 0.06 + Math.sin(a * 41 + p) * 0.025
  }
  hills.forEach((color, layer) => {
    g.beginPath()
    for (let x = 0; x <= w; x += 4) g.lineTo(x, y(ridge(layer, x)))
    g.strokeStyle = gold
    g.lineWidth = (0.035 + layer * 0.012) * cm
    g.stroke()
    g.lineTo(w, h)
    g.lineTo(0, h)
    g.closePath()
    g.fillStyle = color
    g.fill()
  })

  for (const x of faces) {
    g.fillStyle = gold
    // 名字小而疏，居中偏上
    g.font = `600 ${0.78 * cm}px ${serif}`
    g.fillText('末', x - 0.62 * cm, y(7.35))
    g.fillText('支', x + 0.62 * cm, y(7.35))
    g.fillRect(x - 0.32 * cm, y(6.74), 0.64 * cm, 0.045 * cm)

    // 警语在最近那层山的暗处，占下部 35%
    g.font = `600 ${0.6 * cm}px ${sans}`
    g.fillText('吸烟有害健康', x, y(1.62))
    g.font = `400 ${0.38 * cm}px ${sans}`
    g.fillText('本公司提示', x, y(2.32))
    g.fillText('请勿在禁烟场所吸烟', x, y(0.92))
  }

  // 折边常年磨损，露一点浅色
  const front = (PACK.width / 2) * cm
  const back = front + PACK.depth * cm
  g.fillStyle = wear
  for (const x of [w / 2 - back, w / 2 - front, w / 2 + front, w / 2 + back]) g.fillRect(x - 0.025 * cm, 0, 0.05 * cm, h)

  // 盒盖切口的缝
  g.strokeStyle = seam
  g.lineWidth = 0.045 * cm
  g.beginPath()
  g.moveTo(0, y(PACK.cutBack))
  g.lineTo(w / 2 - back, y(PACK.cutBack))
  g.lineTo(w / 2 - front, y(PACK.cutFront))
  g.lineTo(w / 2 + front, y(PACK.cutFront))
  g.lineTo(w / 2 + back, y(PACK.cutBack))
  g.lineTo(w, y(PACK.cutBack))
  g.stroke()
}

/** 烫金：明暗交替的斜向渐变，正交镜头下没有反光变化也能看出是金箔。 */
function goldFoil(g: CanvasRenderingContext2D, w: number, h: number, cm: number): CanvasGradient {
  const gradient = g.createLinearGradient(0, 0, w, h * 0.6)
  const stops = Math.round(w / (0.8 * cm))
  for (let i = 0; i <= stops; i++) gradient.addColorStop(i / stops, ['#f3dca4', '#cf9f54', '#e6c078', '#b98540'][i % 4])
  return gradient
}

/** 哑光印刷卡纸，烫金的地方是金属。 */
function printedCard(): THREE.MeshPhysicalMaterial {
  const w = 2048
  const cm = w / PACK_AROUND
  const h = Math.round(PACK.height * cm)
  const map = canvasTexture(w, h, (g) =>
    paintPack(g, w, h, cm, {
      sky: ['#101a30', '#1d3050'],
      hills: ['#1b2f4d', '#14243e', '#0e1a30', '#0a1222'],
      seam: '#04070e',
      wear: 'rgba(170,190,220,.22)',
      gold: goldFoil(g, w, h, cm)
    })
  )
  // 绿 = 粗糙度，蓝 = 金属度
  const finish = canvasTexture(w, h, (g) => {
    const paper = 'rgb(0,165,0)'
    paintPack(g, w, h, cm, {
      sky: [paper, paper],
      hills: [paper, paper, paper, paper],
      seam: paper,
      wear: paper,
      gold: 'rgb(0,90,110)'
    })
  })
  finish.colorSpace = THREE.NoColorSpace
  return new THREE.MeshPhysicalMaterial({
    map,
    roughnessMap: finish,
    metalnessMap: finish,
    roughness: 1,
    metalness: 1,
    clearcoat: 0.12,
    clearcoatRoughness: 0.5
  })
}

/** 把切口那一圈顶点拉成前低后高，并按高度对上整幅图。 */
function slantCut(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = geometry.attributes.position as THREE.BufferAttribute
  const uv = geometry.attributes.uv as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) {
    if (Math.abs(p.getY(i) - PACK.cutFront) < 0.01) {
      const toBack = THREE.MathUtils.clamp(0.5 - p.getZ(i) / PACK.depth, 0, 1)
      p.setY(i, THREE.MathUtils.lerp(PACK.cutFront, PACK.cutBack, toBack))
    }
    uv.setY(i, p.getY(i) / PACK.height)
  }
  return geometry
}

/** 一片撕开的锡纸，上边毛糙。 */
function tornFoil(width: number, bottom: number, top: number): THREE.BufferGeometry {
  const shape = new THREE.Shape()
  shape.moveTo(-width / 2, bottom)
  shape.lineTo(width / 2, bottom)
  for (let i = 0; i <= 36; i++) {
    shape.lineTo(width / 2 - (width * i) / 36, top + Math.sin(i * 0.7) * 0.05 + (Math.random() - 0.5) * 0.09)
  }
  return new THREE.ShapeGeometry(shape)
}

const NOTE_HEIGHT = 4.4

export class Pack {
  readonly root = new THREE.Group()
  /** 露出来的烟，从这里拖就是抽出一支 */
  readonly sticks: THREE.InstancedMesh
  /** 看不见的整盒大小的点选范围。盒盖开合时范围不变，光标停在边上才不会一开一合 */
  readonly hitbox: THREE.Mesh
  private lid = new THREE.Group()
  private opened = 0
  /** 空盒里的小纸条：写着明天有几支，点空盒时升起来一会儿 */
  private note: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>
  private noteText = ''
  private noteS = 0
  private raised = 0
  private slots: [number, number][] = []

  constructor() {
    const { width, depth, height, edge, cutFront, cutBack } = PACK
    const print = printedCard()
    const card = new THREE.MeshStandardMaterial({ color: 0xf3eee2, roughness: 0.8, side: THREE.DoubleSide })
    const foil = new THREE.MeshStandardMaterial({
      map: canvasTexture(256, 256, (g, w, h) => {
        // 压出来的细密斜纹
        g.fillStyle = '#d9dadb'
        g.fillRect(0, 0, w, h)
        g.lineWidth = 3
        for (let i = -h; i < w; i += 12) {
          g.strokeStyle = i % 24 ? 'rgba(255,255,255,.7)' : 'rgba(95,98,104,.55)'
          g.beginPath()
          g.moveTo(i, 0)
          g.lineTo(i + h, h)
          g.stroke()
        }
      }),
      metalness: 0.85,
      roughness: 0.38,
      side: THREE.DoubleSide
    })
    foil.map!.wrapS = foil.map!.wrapT = THREE.RepeatWrapping
    const add = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh => {
      const mesh = shadowed(new THREE.Mesh(geometry, material))
      parent.add(mesh)
      return mesh
    }

    // 盒身，最后一行是切口处的纸板厚度
    add(this.root, slantCut(wrap(width, depth, edge, [[0, 0, 0], [cutFront, 0, 0], [cutFront, 0, 1], [cutFront, 0.04, 1]])), print)
    add(this.root, cap(width - 0.1, depth - 0.1, 0.03, 5.4), foil)

    // 内框：正面开一个缺口好抽烟，两侧立着
    const half = width / 2 - 0.05
    const face = new THREE.Shape()
    face.moveTo(-half, 4)
    face.lineTo(half, 4)
    face.lineTo(half, 7.7)
    face.lineTo(1.9, 7.7)
    face.quadraticCurveTo(1.6, 7.7, 1.5, 7.35)
    face.quadraticCurveTo(1.35, 6.6, 0.9, 6.6)
    face.lineTo(-0.9, 6.6)
    face.quadraticCurveTo(-1.35, 6.6, -1.5, 7.35)
    face.quadraticCurveTo(-1.6, 7.7, -1.9, 7.7)
    face.lineTo(-half, 7.7)
    add(this.root, new THREE.ShapeGeometry(face), card).position.z = depth / 2 - 0.05
    for (const side of [-1, 1]) {
      const wall = add(this.root, new THREE.PlaneGeometry(depth - 0.1, 3.7).rotateY(Math.PI / 2), card)
      wall.position.set(side * half, 5.85, 0)
    }
    // 前面的锡纸已经撕掉，留一道毛边；后面的还立着
    add(this.root, tornFoil(half * 2 - 0.06, 4, 6.95), foil).position.z = depth / 2 - 0.08
    add(this.root, tornFoil(half * 2 - 0.06, 4, 8.3), foil).position.z = -depth / 2 + 0.07

    // 盒盖绕背面的折线转
    this.lid.position.set(0, cutBack, -depth / 2)
    const shell = new THREE.Group()
    shell.position.set(0, -cutBack, depth / 2)
    add(shell, slantCut(wrap(width, depth, edge, [[cutFront, 0, 0], [height - 0.03, 0, 0], [height, 0.03, 0.7]])), print)
    add(shell, slantCut(wrap(width - 0.05, depth - 0.05, 0.03, [[cutFront, 0, 0], [height - 0.04, 0, 0]])), card)
    add(shell, cap(width - 0.06, depth - 0.06, 0.03, height - 0.04), card)
    add(
      shell,
      cap(width - 0.06, depth - 0.06, 0.03, height),
      new THREE.MeshStandardMaterial({
        map: canvasTexture(1120, 480, (g, w, h) => {
          g.fillStyle = '#101a30'
          g.fillRect(0, 0, w, h)
          g.strokeStyle = 'rgba(170,190,220,.25)'
          g.lineWidth = 10
          g.strokeRect(0, 0, w, h)
          // 顶面只有一枚小小的月亮
          g.fillStyle = goldFoil(g, w, h, 200)
          g.beginPath()
          g.arc(w / 2, h / 2, 62, 0, Math.PI * 2)
          g.fill()
        }),
        roughness: 0.65
      })
    )
    this.lid.add(shell)
    this.root.add(this.lid)

    this.hitbox = new THREE.Mesh(
      new THREE.BoxGeometry(width, height, depth).translate(0, height / 2, 0),
      new THREE.MeshBasicMaterial({ visible: false })
    )
    this.root.add(this.hitbox)

    this.sticks = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(T.radiusCm * 0.96, T.radiusCm * 0.96, 2.7, 24),
      [filterMaterial, filterEndMaterial, filterEndMaterial],
      20
    )
    // 从前排两边开始抽，最后剩下的一支在后排正中
    for (let row = 0; row < 3; row++) {
      const n = row === 1 ? 6 : 7
      for (let i = 0; i < n; i++) this.slots.push([(i - (n - 1) / 2) * 0.78, (row - 1) * 0.72])
    }
    this.slots.sort((a, b) => a[1] - b[1] || Math.abs(a[0]) - Math.abs(b[0]))
    this.setLeft(10)
    this.sticks.castShadow = true
    this.sticks.receiveShadow = true
    this.root.add(this.sticks)

    this.note = shadowed(
      new THREE.Mesh(
        new THREE.PlaneGeometry(4, NOTE_HEIGHT),
        new THREE.MeshStandardMaterial({ roughness: 0.95, side: THREE.DoubleSide })
      )
    )
    this.note.rotation.set(-0.12, 0, 0.03)
    this.note.visible = false
    this.root.add(this.note)
  }

  /** 盒子空了：翻开，升起写着明天支数的小纸条。 */
  showNote(tomorrow: number): void {
    const text = `明天 ${tomorrow} 支`
    if (text !== this.noteText) {
      this.noteText = text
      const { material } = this.note
      material.map?.dispose()
      material.map = canvasTexture(512, Math.round((512 * NOTE_HEIGHT) / 4), (g, w, h) => {
        g.fillStyle = '#f6efdc'
        g.fillRect(0, 0, w, h)
        g.fillStyle = '#3a3226'
        g.font = '600 104px "Songti SC", "STSong", "SimSun", serif'
        g.textAlign = 'center'
        g.textBaseline = 'middle'
        g.fillText(text, w / 2, 150)
      })
      material.needsUpdate = true
    }
    this.noteS = 4
  }

  /** 纸条还在外面。 */
  get noteOut(): boolean {
    return this.noteS > 0 || this.raised > 0.01
  }

  /** 光标移上来时翻开，平时合着。 */
  update(dt: number, open: boolean): void {
    this.noteS = Math.max(0, this.noteS - dt)
    this.raised += ((this.noteS > 0 && this.opened > 0.7 ? 1 : 0) - this.raised) * (1 - Math.exp(-dt * 7))
    this.note.visible = this.raised > 0.01
    this.note.position.y = THREE.MathUtils.lerp(4, 9, this.raised)
    // 纸条收回去了再合盖，不会夹住
    const wide = open || this.noteS > 0 || this.raised > 0.15
    this.opened += ((wide ? 1 : 0) - this.opened) * (1 - Math.exp(-dt * 11))
    this.lid.rotation.x = this.opened * -1.95
  }

  /** 盒里剩几支。下一支要抽的稍微冒头。 */
  setLeft(left: number): void {
    const m = new THREE.Matrix4()
    this.slots.forEach(([x, z], i) => {
      this.sticks.setMatrixAt(i, m.makeTranslation(x, 7 + (i === left - 1 ? 0.22 : 0), z))
    })
    this.sticks.instanceMatrix.needsUpdate = true
    this.sticks.count = Math.min(this.slots.length, left)
    // 点选范围是按支数缓存的，要重算
    this.sticks.boundingSphere = null
    this.sticks.boundingBox = null
  }
}

const FLAME_FRAG = /* glsl */ `
varying vec2 vUv;
uniform float uTime, uPower, uLean;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
}
void main() {
  float y = vUv.y / max(uPower, 0.05);
  float x = (vUv.x - 0.5) * 2.0;
  x += y * y * (uLean + (noise(vec2(uTime * 5.0, y * 2.5 - uTime * 6.0)) - 0.5) * 0.4);
  float width = 0.36 * sqrt(clamp(y * 7.0, 0.0, 1.0)) * pow(clamp(1.0 - y, 0.0, 1.0), 0.65);
  float body = (1.0 - smoothstep(width * 0.25, width + 1e-4, abs(x))) * step(y, 1.0);
  float core = (1.0 - smoothstep(0.0, width * 0.6 + 1e-4, abs(x))) * smoothstep(0.08, 0.35, y);
  vec3 color = mix(vec3(1.0, 0.36, 0.05), vec3(1.0, 0.86, 0.5), core);
  color = mix(vec3(0.12, 0.25, 1.0), color, smoothstep(0.02, 0.24, y));
  float halo = exp(-(x * x * 5.0 + (y - 0.45) * (y - 0.45) * 7.0)) * 0.14 * uPower;
  halo *= (1.0 - smoothstep(0.6, 1.0, abs(vUv.x - 0.5) * 2.0)) * (1.0 - smoothstep(0.75, 1.0, vUv.y)) * smoothstep(0.0, 0.1, vUv.y);
  // 背景是透明的，透明度要跟着亮度走，否则会露出一块黑底
  vec3 light = min(color * body * 0.95 + vec3(1.0, 0.45, 0.12) * halo, 1.0);
  gl_FragColor = vec4(light, max(light.r, max(light.g, light.b)));
}
`

/** 拉丝黄铜；engraved 时正反两面刻一圈边框和细竖纹。 */
function brushed(engraved: boolean): THREE.CanvasTexture {
  return canvasTexture(1024, 640, (g, w, h) => {
    g.fillStyle = '#d3ab62'
    g.fillRect(0, 0, w, h)
    for (let i = 0; i < 1500; i++) {
      g.fillStyle = Math.random() > 0.5 ? 'rgba(255,232,180,.1)' : 'rgba(110,74,26,.1)'
      g.fillRect(Math.random() * w, Math.random() * h, 1, 60 + Math.random() * 320)
    }
    if (!engraved) return
    const face = w * 0.13
    for (const x of [w / 2, 0, w]) {
      // 每道刻线一暗一亮，像凹进去的
      for (let line = -face; line <= face; line += 9) {
        g.fillStyle = 'rgba(70,42,10,.5)'
        g.fillRect(x + line, 80, 2, h - 160)
        g.fillStyle = 'rgba(255,240,200,.45)'
        g.fillRect(x + line + 2, 80, 1.5, h - 160)
      }
      g.lineWidth = 4
      g.strokeStyle = 'rgba(70,42,10,.65)'
      g.strokeRect(x - face - 10, 66, face * 2 + 20, h - 132)
      // 中间留一块素面的椭圆牌
      g.fillStyle = '#dcb66e'
      g.beginPath()
      g.ellipse(x, h / 2, face * 0.52, 105, 0, 0, Math.PI * 2)
      g.fill()
      g.stroke()
    }
  })
}

/** 防风罩：不锈钢，前后各有几排透气孔。 */
function perforated(): THREE.CanvasTexture {
  return canvasTexture(1024, 512, (g, w, h) => {
    g.fillStyle = '#d8dadc'
    g.fillRect(0, 0, w, h)
    g.globalCompositeOperation = 'destination-out'
    for (const x of [w / 2, 0, w]) {
      for (let row = 0; row < 3; row++) {
        const n = row % 2 ? 2 : 3
        for (let i = 0; i < n; i++) {
          g.beginPath()
          g.arc(x + (i - (n - 1) / 2) * 88, 105 + row * 105, 30, 0, Math.PI * 2)
          g.fill()
        }
      }
    }
  })
}

export class Lighter {
  readonly root = new THREE.Group()
  /** 火苗中心相对底座的位置 */
  static readonly flameAt = new THREE.Vector3(-0.4, 6.7, 0)
  /** 火力 0..1 */
  power = 0
  private flame: THREE.Mesh
  private lid = new THREE.Group()
  /** 绕机身中间转，花式用 */
  private body = new THREE.Group()
  /** 还要转多少圈，带方向；转完归零 */
  private spinning = 0
  /** 盖子翻开多少 0..1 */
  private opened = 0
  private light = new THREE.PointLight(0xffa14a, 0, 45, 2)
  private uniforms = { uTime: { value: 0 }, uPower: { value: 0 }, uLean: { value: 0 } }

  constructor() {
    const width = 2.5
    const depth = 1.15
    const split = 3.9
    const brass = new THREE.MeshStandardMaterial({ map: brushed(true), metalness: 1, roughness: 0.3 })
    const brassPlain = new THREE.MeshStandardMaterial({ map: brushed(false), metalness: 1, roughness: 0.3 })
    const inside = new THREE.MeshStandardMaterial({ color: 0xa89468, metalness: 1, roughness: 0.5, side: THREE.DoubleSide })
    const steel = new THREE.MeshStandardMaterial({ color: 0xd4d6d8, metalness: 1, roughness: 0.3 })
    const dark = new THREE.MeshStandardMaterial({ color: 0x77777a, metalness: 1, roughness: 0.5 })
    const add = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh => {
      const mesh = shadowed(new THREE.Mesh(geometry, material))
      parent.add(mesh)
      return mesh
    }

    // 外壳
    add(
      this.root,
      wrap(width, depth, 0.24, [[0, 0.1, -0.7], [0.1, 0, 0], [split, 0, 0], [split, 0, 1], [split, 0.09, 1]]),
      brass
    )
    // 内胆：顶板、带孔的防风罩、棉芯、砂轮
    add(this.root, cap(width - 0.12, depth - 0.12, 0.18, split + 0.05), steel)
    const guard = add(
      this.root,
      wrap(1.15, 0.8, 0.3, [[split, 0, 0], [5.6, 0, 0]]),
      new THREE.MeshStandardMaterial({ map: perforated(), alphaTest: 0.5, metalness: 1, roughness: 0.32, side: THREE.DoubleSide })
    )
    guard.position.x = -0.4
    const wick = add(this.root, new THREE.CylinderGeometry(0.13, 0.15, 1.2, 14), new THREE.MeshStandardMaterial({ color: 0x2c241d, roughness: 1 }))
    wick.position.set(-0.4, split + 0.6, 0)

    const teeth = new THREE.Shape()
    for (let i = 0; i < 64; i++) {
      const r = i % 4 < 2 ? 0.41 : 0.36
      const a = (i / 64) * Math.PI * 2
      if (i === 0) teeth.moveTo(r, 0)
      else teeth.lineTo(Math.cos(a) * r, Math.sin(a) * r)
    }
    const wheel = add(this.root, new THREE.ExtrudeGeometry(teeth, { depth: 0.4, bevelEnabled: false }).translate(0, 0, -0.2), dark)
    wheel.position.set(0.58, 4.92, 0)
    for (const side of [-1, 1]) {
      const bracket = add(this.root, new RoundedBoxGeometry(0.36, 1.15, 0.07, 2, 0.03), steel)
      bracket.position.set(0.58, split + 0.55, side * 0.27)
    }
    const axle = add(this.root, new THREE.CylinderGeometry(0.09, 0.09, 0.66, 16).rotateX(Math.PI / 2), steel)
    axle.position.set(0.58, 4.92, 0)

    // 盖子：转轴在左侧，拿起来时翻开
    this.lid.position.set(-width / 2, split + 0.02, 0)
    const shell = new THREE.Group()
    shell.position.x = width / 2
    const tall = 2.1
    add(shell, wrap(width, depth, 0.24, [[0, 0, 0], [tall - 0.12, 0, 0], [tall - 0.04, 0.03, 0.5], [tall, 0.12, 0.95]]), brassPlain)
    add(shell, cap(width - 0.24, depth - 0.24, 0.12, tall), brassPlain)
    add(shell, wrap(width - 0.1, depth - 0.1, 0.19, [[0, 0, 0], [tall - 0.06, 0, 0]]), inside)
    add(shell, cap(width - 0.24, depth - 0.24, 0.12, tall - 0.06), inside)
    this.lid.add(shell)
    this.root.add(this.lid)
    const hinge = add(this.root, new THREE.CylinderGeometry(0.08, 0.08, 0.7, 14).rotateX(Math.PI / 2), brassPlain)
    hinge.position.set(-width / 2 - 0.03, split, 0)

    this.flame = new THREE.Mesh(
      new THREE.PlaneGeometry(2.4, 2.9).translate(0, 1.45, 0),
      new THREE.ShaderMaterial({
        vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: FLAME_FRAG,
        uniforms: this.uniforms,
        transparent: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        depthWrite: false
      })
    )
    this.flame.position.set(-0.4, 5.35, 0)
    this.light.position.set(-0.4, 7, 0.6)
    this.root.add(this.flame, this.light)

    const pivot = 3
    const inner = new THREE.Group()
    inner.add(...this.root.children)
    inner.position.y = -pivot
    this.body.position.y = pivot
    this.body.add(inner)
    this.root.add(this.body)
  }

  /** 还在转 */
  get busy(): boolean {
    return this.spinning !== 0
  }

  /** 在手里转一圈，direction 是 1 或 -1。 */
  spin(direction: number): void {
    this.spinning = direction
  }

  update(dt: number, time: number, burning: boolean, lean: number, camera: THREE.Camera): void {
    this.power += ((burning ? 1 : 0) - this.power) * Math.min(1, dt * (burning ? 14 : 22))
    this.opened += ((burning ? 1 : 0) - this.opened) * (1 - Math.exp(-dt * 20))
    this.lid.rotation.z = this.opened * 2.05
    this.uniforms.uPower.value = this.power
    this.uniforms.uTime.value = time
    this.uniforms.uLean.value += (lean - this.uniforms.uLean.value) * Math.min(1, dt * 8)
    this.flame.visible = this.power > 0.03
    const left = Math.max(0, Math.abs(this.spinning) - dt / T.lighterSpinS)
    this.spinning = Math.sign(this.spinning) * left
    // 起手快，收尾慢
    this.body.rotation.z = Math.sign(this.spinning) * left * left * Math.PI * 2
    this.flame.quaternion.copy(this.root.quaternion).multiply(this.body.quaternion).invert().multiply(camera.quaternion)
    this.light.intensity = this.power * (75 + Math.sin(time * 31) * 7 + Math.sin(time * 17) * 7)
  }
}
