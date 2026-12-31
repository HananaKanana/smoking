import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import type { Bridge, TrayStyle } from '../../shared/bridge'
import type { Quota } from '../../shared/quota'
import { BreathSensor } from './io/breath'
import { Sound } from './io/sound'
import { Cigarette } from './sim/cigarette'
import { Habit } from './sim/habit'
import { Lungs } from './sim/lungs'
import { T } from './tuning'
import { AshChunks } from './view/ashChunks'
import { Bits } from './view/bits'
import { CigaretteView, createButt, createHalves } from './view/cigaretteView'
import { Ashtray, createShadowCatcher, Lighter, Pack, type Pose } from './view/props'
import { Rings } from './view/rings'
import { Scorch } from './view/scorch'
import { Smoke } from './view/smoke'

type Prop = 'ashtray' | 'pack' | 'lighter'
/** mouth = 含着烟时能点的地方：嘴边一片，和刚才点烟的位置 */
type Target = Prop | 'sticks' | 'cigarette' | 'ash' | 'mouth'

/** 一次按下到松开。pending = 还分不清是点、按住还是拖；spent = 动作已经完成，等着松开鼠标。 */
interface Press {
  target: Target
  mode: 'pending' | 'drag' | 'inhale' | 'exhale' | 'spent'
  start: THREE.Vector2
  /** 光标相对物件的偏移 */
  offset: THREE.Vector2
  /** 扫灰时手上一帧在哪 */
  last: THREE.Vector2
  seconds: number
}

const UP = new THREE.Vector3(0, 1, 0)
const DOWN = new THREE.Vector3(0, -1, 0)
/** 从场景指向镜头。正交镜头，物件拖到哪里大小和角度都一样 */
const TO_CAMERA = new THREE.Vector3(0, 27, 26).normalize()
/** 画面里的「上」 */
const SCREEN_UP = new THREE.Vector3(0, TO_CAMERA.z, -TO_CAMERA.y)
/** 叼着的烟的中点。投影是屏幕正中，再由 lipsCamera 整体下移到嘴的高度 */
const LIPS_FOCUS = TO_CAMERA.clone().multiplyScalar(30)
/** 叼着的烟单独用透视镜头画，放在这一层 */
const LIPS_LAYER = 1
/** 平放在桌面上时烟头的朝向 */
const LYING = new THREE.Vector3(-0.92, 0, -0.38).normalize()
/** 默认位置：离屏幕右下角多少厘米 */
const HOME: Record<Prop, [number, number]> = { ashtray: [9, 7], pack: [6, 15.5], lighter: [14, 16.5] }
/** 各物件在桌面上占的半径和高度（cm），用来避免互相穿过 */
const FOOTPRINT: Record<Prop, number> = { ashtray: 6.1, pack: 3.3, lighter: 1.4 }
const HEIGHT: Record<Prop, number> = { ashtray: 2.6, pack: 9.2, lighter: 6.3 }
const PROPS = ['ashtray', 'pack', 'lighter'] as const
const MAX_BUTTS = 30
const STORAGE_KEY = 'positions'
const BUTTS_KEY = 'butts'
const ASH_KEY = 'ash'
const CIGARETTE_KEY = 'cigarette'
/** 从缸里倒出去的东西往屏幕下方掉；先朝镜头抬高，免得穿过别的物件 */
const SCREEN_DOWN = SCREEN_UP.clone().negate()
const DUMP_LIFT = TO_CAMERA.clone().multiplyScalar(15)

export class App {
  readonly sound = new Sound()
  readonly breath = new BreathSensor()

  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 1000)
  /** 看嘴边的烟用的镜头。从很远处推近，正交到透视的过渡没有跳变 */
  private lipsCamera = new THREE.PerspectiveCamera(60, 1, 1, 3000)
  /** 0 = 在桌面上，1 = 在嘴边 */
  private closeness = 0
  private cameraHome = TO_CAMERA.clone().multiplyScalar(400)
  private lamp = new THREE.DirectionalLight(0xfff0dc, 2.6)
  /** 火头照亮周围的光。常驻场景：灯的数量一变，所有材质都要重新编译，会卡顿 */
  private glow = new THREE.PointLight(0xff5a1c, 0, 14, 2)
  private smoke: Smoke

  private ashtray = new Ashtray()
  private pack = new Pack()
  private lighter = new Lighter()
  private ash = new Bits('ash', this.ashtray, 600)
  private chunks = new AshChunks(this.ash)
  private sparks = new Bits('spark', this.ashtray, 60)
  private butts: THREE.Group[] = []
  private rings = new Rings()
  private scorch = new Scorch()
  protected warmSamples: THREE.Object3D[] = []
  /** 折断后正在掉落、随后消失的两截 */
  private halves: { root: THREE.Group; velocity: THREE.Vector3; spin: THREE.Vector3; life: number }[] = []

  /** 从缸里倒出来、正往屏幕下面掉的烟头 */
  private falling: { root: THREE.Group; velocity: THREE.Vector3; spin: THREE.Vector3 }[] = []
  /** 倒烟灰缸时往前倾的幅度 */
  private tilt = 0
  private habit = new Habit()

  /** 每厘米多少像素 */
  private scale = 14
  private width = window.innerWidth
  private height = window.innerHeight
  /** 物件在屏幕上的位置（像素），对应它贴着桌面的中心点 */
  private at: Record<Prop, THREE.Vector2> = {
    ashtray: new THREE.Vector2(),
    pack: new THREE.Vector2(),
    lighter: new THREE.Vector2()
  }

  private cigarette: {
    sim: Cigarette
    view: CigaretteView
    /** 搁在烟灰缸的哪个缺口；null 表示平放在桌面 */
    notch: number | null
    /** 平放时滤嘴端的屏幕位置 */
    lying: THREE.Vector2
    /** 掐灭后插在缸里的位置（相对缸中心） */
    planted: THREE.Vector3 | null
    /** 拿到了嘴边。放下后回到 notch 或 lying */
    atLips: boolean
    /** 这次拿到嘴边已经吸过一口，呼完就放回去 */
    puffed: boolean
  } | null = null

  private lungs = new Lungs()
  /** 上次吸烟时嘴的位置（像素），烟从这里呼出来 */
  private mouth = new THREE.Vector2()
  private press: Press | null = null
  private hover: Target | null = null
  private interactive = false
  private snapped = false
  private lighting = false
  /** 拿在手里但盖子甩合上了 */
  private lidShut = false
  /** 拿着的烟在哪：手里、缸沿上方（松手就搁下）、缸里（能弹灰、能往下插） */
  private zone: 'hand' | 'rest' | 'bowl' = 'hand'
  /** 缸沿上方时对着哪个缺口 */
  private hoverNotch: number | null = null
  /** 插到底时的位置（相对缸中心），之后不再跟着光标跑 */
  private stubAt = new THREE.Vector3()
  /** 刚换了姿势时从 0 慢慢回到 1，烟先缓后跟手 */
  private ease = 1
  /** 在缸里停留的时间；超过门槛后慢慢往下插，插到底 stub 开始涨 */
  private dwell = 0
  private stub = 0
  /** 插在缸里转过的角度 */
  private stubAngle = 0
  private stubMove = new THREE.Vector2()
  private shake = 0
  /** 点一下烟后自动吸，还剩多少秒 */
  private autoPuff = 0
  /** 点哪里开始抽这一口的。光标多半还停在那，原地再点就吐烟圈 */
  private puffSpot = new THREE.Vector2(-1000, -1000)
  /** 弹灰时烟头往下一点的幅度 */
  private tap = 0
  private trayStyle: TrayStyle = 'ceramic'
  /** 刚掐灭的地方（相对缸中心）还冒着的余烟，left 是剩下几秒 */
  private stubWisp: { offset: THREE.Vector3; left: number } | null = null
  private savedCigarette = ''

  private pointer = new THREE.Vector2(-1000, -1000)
  private previousPointer = new THREE.Vector2(-1000, -1000)
  /** 光标速度，cm/秒，y 向上 */
  private velocity = new THREE.Vector2()
  private lastFastMove = new THREE.Vector2()
  private lastFastAt = 0
  private reversals: number[] = []

  private raycaster = new THREE.Raycaster()
  private previousEmber: THREE.Vector2 | null = null
  private running = false
  private lastFrame = 0
  private lastClock = Date.now()
  private time = 0
  /** performance.now() 超过这个时刻且没有别的动静，就停止绘制 */
  private awakeUntil = 0
  /** 这个时刻之前保持满帧：烟灰、火星还在飞 */
  private livelyUntil = 0

  constructor(
    private canvas: HTMLCanvasElement,
    private mouthRing: SVGSVGElement,
    private bridge: Bridge
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' })
    this.renderer.autoClear = false
    this.renderer.setClearColor(0x000000, 0)
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.shadowMap.enabled = true
    this.smoke = new Smoke(this.renderer)
    this.buildScene()
    this.bindInput()
    this.mouthRing.style.top = `calc(${T.mouth.y * 100}% - 14px)`
    this.resize()
    this.warmUp()
    if (!this.loadPositions()) this.goHome()
    this.loadButts()
    this.loadAsh()
    this.loadCigarette()
    window.setInterval(() => this.persist(), 2000)
    window.addEventListener('pagehide', () => this.persist())
    this.ashtray.setStain(this.habit.stain)
    // 画面停着的时候也留意：焦痕该长好了、有人在吹灰
    window.setInterval(() => {
      if (this.running || document.hidden) return
      // 焦痕到时间该长好了
      if (this.scorch.busy) this.wake()
      if (!this.breath.active || !this.ash.onTableAny) return
      this.breath.update(0.1)
      if (this.breath.strength > T.sweep.micStrength) this.wake(2)
    }, 100)
    window.addEventListener('resize', () => {
      const before = new THREE.Vector2(this.width, this.height)
      this.resize()
      // 换了屏幕或分辨率：保持相对位置
      const ratio = new THREE.Vector2(this.width, this.height).divide(before)
      for (const p of [...Object.values(this.at), ...(this.cigarette ? [this.cigarette.lying] : [])]) p.multiply(ratio)
      this.settle()
    })
  }

  // ————————————————————— 菜单命令 —————————————————————

  setTrayStyle(style: TrayStyle): void {
    this.trayStyle = style
    this.ashtray.setStyle(style)
    this.wake()
  }

  setQuota(quota: Quota): void {
    this.habit.setQuota(quota)
    this.pack.setLeft(this.habit.left)
    this.wake()
  }

  setScale(scale: number): void {
    this.scale = scale
    this.resize()
    this.settle()
  }

  goHome(): void {
    for (const prop of ['ashtray', 'pack', 'lighter'] as const) {
      const [right, bottom] = HOME[prop]
      this.at[prop].set(this.width - right * this.scale, this.height - bottom * this.scale)
    }
    if (this.cigarette && this.cigarette.notch === null && !this.cigarette.planted) {
      this.cigarette.atLips = false
      this.cigarette.lying.copy(this.besidePack())
    }
    this.settle()
  }

  emptyAshtray(): void {
    this.dumpTray(true)
    this.scorch.heal()
  }

  // ————————————————————— 场景与坐标 —————————————————————

  private buildScene(): void {
    const pmrem = new THREE.PMREMGenerator(this.renderer)
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    this.scene.environmentIntensity = 0.5
    pmrem.dispose()

    this.camera.position.copy(this.cameraHome)
    this.camera.lookAt(0, 0, 0)
    this.lipsCamera.quaternion.copy(this.camera.quaternion)
    this.lipsCamera.layers.set(LIPS_LAYER)
    this.lamp.layers.enable(LIPS_LAYER)
    this.glow.layers.enable(LIPS_LAYER)

    this.lamp.castShadow = true
    this.lamp.shadow.mapSize.set(4096, 4096)
    this.lamp.shadow.bias = -0.0005
    this.lamp.shadow.normalBias = 0.05
    this.lamp.shadow.radius = 3

    this.pack.root.rotation.y = -0.28
    this.lighter.root.rotation.y = 0.35
    this.scene.add(
      this.lamp,
      this.lamp.target,
      createShadowCatcher(),
      this.ashtray.root,
      this.pack.root,
      this.lighter.root,
      this.glow,
      this.scorch.root,
      this.ash.mesh,
      this.chunks.root,
      this.sparks.mesh
    )
  }

  /** 之后才会出现的东西先编译好材质，免得第一次出现时顿一下。留着引用不释放，编译结果才不会被回收。 */
  private warmUp(): void {
    const samples = [new CigaretteView().root, createButt(20).root, ...createHalves().map((half) => half.root)]
    this.scene.add(...samples)
    this.renderer.compile(this.scene, this.camera)
    this.renderer.compile(this.scene, this.lipsCamera)
    for (const sample of samples) sample.removeFromParent()
    this.warmSamples = samples
  }

  private resize(): void {
    if (window.innerWidth === 0 || window.innerHeight === 0) return
    this.width = window.innerWidth
    this.height = window.innerHeight
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setSize(this.width, this.height, false)

    const halfWidth = this.width / this.scale / 2
    const halfHeight = this.height / this.scale / 2
    Object.assign(this.camera, { left: -halfWidth, right: halfWidth, top: halfHeight, bottom: -halfHeight })
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld()

    // 影子要覆盖整块屏幕对应的桌面
    const reach = Math.hypot(halfWidth, halfHeight / TO_CAMERA.y) + 12
    this.lamp.position.set(-0.41, 0.87, -0.26).setLength(reach + 60)
    const shadow = this.lamp.shadow.camera
    Object.assign(shadow, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 120 + reach * 2 })
    shadow.updateProjectionMatrix()

    this.smoke.resize(this.width / this.height)
    this.rings.resize(this.width, this.height)
    this.previousEmber = null
  }

  /** 把物件收进屏幕、摆到位并保存。 */
  private settle(): void {
    const s = this.scale
    const clamp = (p: THREE.Vector2, top: number): void => {
      p.x = THREE.MathUtils.clamp(p.x, 2 * s, Math.max(2 * s, this.width - 2 * s))
      p.y = THREE.MathUtils.clamp(p.y, top * s, Math.max(top * s, this.height - s))
    }
    clamp(this.at.ashtray, 4)
    clamp(this.at.pack, 6)
    clamp(this.at.lighter, 6)
    if (this.cigarette) clamp(this.cigarette.lying, 2)
    this.moveAshtray()
    this.separate('pack')
    this.separate('lighter')
    this.clearLying()
    const saved = Object.fromEntries(
      Object.entries(this.at).map(([prop, p]) => [prop, [p.x / this.width, p.y / this.height]])
    )
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved))
    this.persist()
    this.wake()
  }

  private loadPositions(): boolean {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Record<Prop, [number, number]> | null
      if (!saved) return false
      for (const prop of ['ashtray', 'pack', 'lighter'] as const) {
        const [x, y] = saved[prop]
        if (!Number.isFinite(x) || !Number.isFinite(y)) return false
        this.at[prop].set(x * this.width, y * this.height)
      }
      this.settle()
      return true
    } catch {
      return false
    }
  }

  /** 把一样东西从别的东西上推开，不让它们叠着穿过去。 */
  private separate(prop: Prop): void {
    const position = this.toWorld(this.at[prop])
    const obstacles = PROPS.filter((other) => other !== prop).map((other) => ({
      at: this.toWorld(this.at[other]),
      radius: FOOTPRINT[other]
    }))
    const c = this.cigarette
    if (prop !== 'ashtray' && c?.notch != null) {
      // 搁着的烟有一截伸在缸外
      const out = new THREE.Vector3(Math.cos(c.notch), 0, Math.sin(c.notch)).multiplyScalar(7.4)
      obstacles.push({ at: this.toWorld(this.at.ashtray).add(out), radius: 0.9 })
    }
    let moved = false
    for (let i = 0; i < 4; i++) {
      for (const { at, radius } of obstacles) {
        const away = position.clone().sub(at).setY(0)
        const gap = FOOTPRINT[prop] + radius + 0.15
        const distance = away.length()
        if (distance >= gap - 1e-3) continue
        if (distance < 1e-3) away.set(1, 0, 0)
        position.addScaledVector(away.normalize(), gap - distance)
        moved = true
      }
    }
    if (moved) this.at[prop].copy(this.toPx(position))
  }

  /** 平放的烟离某样东西的中心多远（水平方向），from 是滤嘴端。 */
  private lyingOffset(from: THREE.Vector3, prop: Prop): THREE.Vector3 {
    const center = this.toWorld(this.at[prop])
    const length = this.cigarette?.view.length ?? 0
    const along = THREE.MathUtils.clamp(center.clone().sub(from).dot(LYING), 0, length)
    return from.clone().addScaledVector(LYING, along).sub(center).setY(0)
  }

  /** 平放在桌面的烟，被别的东西压到就让开。 */
  private clearLying(): void {
    const c = this.cigarette
    if (!c || c.notch !== null || c.planted) return
    const from = this.toWorld(c.lying, T.radiusCm)
    let moved = false
    for (let i = 0; i < 4; i++) {
      for (const prop of PROPS) {
        const away = this.lyingOffset(from, prop)
        const gap = FOOTPRINT[prop] + T.radiusCm + 0.1
        const distance = away.length()
        if (distance >= gap - 1e-3) continue
        if (distance < 1e-3) away.set(0, 0, 1)
        from.addScaledVector(away.normalize(), gap - distance)
        moved = true
      }
    }
    if (moved) c.lying.copy(this.toPx(from))
  }

  /** 拿在手里的东西要抬多高，才能从附近的东西上面越过去。 */
  private carryHeight(px: THREE.Vector2, self: Prop | null, base: number): number {
    let height = base
    for (const prop of PROPS) {
      if (prop === self || this.at[prop].distanceTo(px) > 14 * this.scale) continue
      height = Math.max(height, HEIGHT[prop] + (self ? 0.4 : 1.4))
    }
    return height
  }

  /** 屏幕上一点落在某个高度的水平面上的位置。 */
  private toWorld(px: THREE.Vector2, y = 0): THREE.Vector3 {
    const ndc = new THREE.Vector2((px.x / this.width) * 2 - 1, 1 - (px.y / this.height) * 2)
    this.raycaster.setFromCamera(ndc, this.camera)
    const { origin, direction } = this.raycaster.ray
    return origin.clone().addScaledVector(direction, (y - origin.y) / direction.y)
  }

  private toPx(world: THREE.Vector3): THREE.Vector2 {
    const p = world.clone().project(this.camera)
    return new THREE.Vector2((p.x * 0.5 + 0.5) * this.width, (0.5 - p.y * 0.5) * this.height)
  }

  private get nearLips(): boolean {
    return this.closeness > 0.004
  }

  /** 烟身上一点在屏幕上的位置。凑近时用的是另一个镜头。 */
  private cigarettePx(world: THREE.Vector3): THREE.Vector2 {
    if (!this.nearLips) return this.toPx(world)
    const p = world.clone().project(this.lipsCamera)
    return new THREE.Vector2((p.x * 0.5 + 0.5) * this.width, (0.5 - p.y * 0.5) * this.height)
  }

  /** 光标离嘴的位置多远（占短边的比例）。 */
  private mouthDistance(): number {
    const { x, y } = this.pointer
    return Math.hypot(x - this.width / 2, y - this.height * T.mouth.y) / Math.min(this.width, this.height)
  }

  private updateLipsCamera(dt: number): void {
    const target = this.cigarette?.atLips ? 1 : 0
    this.closeness += (target - this.closeness) * (1 - Math.exp(-dt * T.mouth.moveRate))
    if (!this.cigarette) this.closeness = 0
    const near = this.nearLips
    this.cigarette?.view.root.traverse((o) => o.layers.set(near ? LIPS_LAYER : 0))
    if (!near) return
    const distance = 1 / THREE.MathUtils.lerp(1 / 2000, 1 / T.mouth.eyeCm, this.closeness)
    const camera = this.lipsCamera
    camera.position.copy(LIPS_FOCUS).addScaledVector(TO_CAMERA, distance)
    camera.fov = 2 * THREE.MathUtils.radToDeg(Math.atan(this.height / this.scale / 2 / distance))
    camera.aspect = this.width / this.height
    camera.near = Math.max(1, distance * 0.05)
    camera.far = distance + 600
    // 平移画面而不是挪镜头，透视不变；越凑近移得越多，离开桌面时没有跳变
    const down = (T.mouth.y - 0.5) * this.height * this.closeness
    camera.setViewOffset(this.width, this.height, 0, -down, this.width, this.height)
    camera.updateMatrixWorld()
  }

  private toUv(px: THREE.Vector2): THREE.Vector2 {
    return new THREE.Vector2(px.x / this.width, 1 - px.y / this.height)
  }

  private besidePack(): THREE.Vector2 {
    const { x, y } = this.at.pack
    // 平放的烟从滤嘴向左伸出约 8cm，左边放不下就放右边
    const left = x - 4.5 * this.scale
    return new THREE.Vector2(left > 10 * this.scale ? left : x + 13 * this.scale, y + 2.5 * this.scale)
  }

  // ————————————————————— 点选 —————————————————————

  private cigaretteDistance(): number {
    if (!this.cigarette) return Infinity
    const { view } = this.cigarette
    const from = this.cigarettePx(view.root.position)
    const line = this.cigarettePx(view.tip(new THREE.Vector3())).sub(from)
    const p = this.pointer.clone().sub(from)
    const t = THREE.MathUtils.clamp(p.dot(line) / Math.max(line.lengthSq(), 1e-6), 0, 1)
    return p.distanceTo(line.multiplyScalar(t))
  }

  private trayDistance(): number {
    return this.toWorld(this.pointer, Ashtray.rimY).sub(this.ashtray.center).setY(0).length()
  }

  /** 正抽着这一口：吸的时候也算，免得点穿到下面的软件。 */
  private overMouth(inside: boolean): boolean {
    const c = this.cigarette
    return inside && c?.atLips === true && c.sim.lit && (this.autoPuff > 0 || this.lungs.smoke > 0)
  }

  private findTarget(): Target | null {
    if (this.overMouth(this.puffSpot.distanceTo(this.pointer) < T.ring.spotCm * this.scale)) return 'mouth'
    if (this.cigaretteDistance() < Math.max(9, this.scale * (this.cigarette?.atLips ? 2.2 : 0.8))) return 'cigarette'
    if (this.overMouth(this.mouthDistance() < T.mouth.enter)) return 'mouth'
    this.toWorld(this.pointer) // 让射线对准光标
    if (this.raycaster.intersectObject(this.lighter.root, true).some((hit) => hit.object.visible)) return 'lighter'
    const packHits = this.raycaster.intersectObject(this.pack.root, true)
    if (packHits.length > 0) {
      const first = packHits.find((hit) => hit.object !== this.pack.hitbox)
      return first?.object === this.pack.sticks ? 'sticks' : 'pack'
    }
    const ground = this.toWorld(this.pointer).sub(this.ashtray.center).setY(0).length()
    if (Math.min(ground, this.trayDistance()) < Ashtray.bodyRadius) return 'ashtray'
    const table = this.toWorld(this.pointer)
    if (this.ash.near(table, T.sweep.grabCm) || this.scorch.near(table)) return 'ash'
    return null
  }

  /** 光标不在物件上时，让鼠标穿透给下面的软件。 */
  private updateHover(): void {
    if (!this.press) {
      const hover = this.findTarget()
      if (hover !== this.hover) {
        this.hover = hover
        // 可能已经过了一天：烟盒换成新的，缸也褪了一点
        this.pack.setLeft(this.habit.left)
        this.habit.fade()
        this.ashtray.setStain(this.habit.stain)
        this.wake()
      }
    }
    const interactive = this.press !== null || this.hover !== null
    if (interactive !== this.interactive) {
      this.interactive = interactive
      this.bridge.setInteractive(interactive)
    }
    const dragging = this.press?.mode === 'drag'
    this.canvas.style.cursor = dragging ? 'grabbing' : this.hover === 'mouth' ? 'pointer' : this.hover ? 'grab' : 'default'
  }

  // ————————————————————— 输入 —————————————————————

  private bindInput(): void {
    const canvas = this.canvas
    window.addEventListener('pointermove', (e) => {
      this.pointer.set(e.clientX, e.clientY)
      this.updateHover()
      if (this.press) this.wake()
    })
    document.addEventListener('pointerleave', () => {
      if (this.press) return
      this.pointer.set(-1000, -1000)
      this.updateHover()
    })
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      this.sound.unlock()
      this.pointer.set(e.clientX, e.clientY)
      this.updateHover()
      if (!this.hover) return
      canvas.setPointerCapture(e.pointerId)
      this.pressDown(this.hover)
    })
    canvas.addEventListener('pointerup', (e) => {
      if (e.button === 0) this.release(true)
    })
    canvas.addEventListener('pointercancel', () => this.release(false))
    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      if (this.hover) this.bridge.openMenu()
    })
    document.addEventListener('visibilitychange', () => {
      this.sound.setHidden(document.hidden)
      if (document.hidden) this.release(false)
      else this.wake()
    })
  }

  private pressDown(target: Target): void {
    const origin =
      target === 'cigarette' || target === 'ash' || target === 'mouth' ? this.pointer : this.at[target === 'sticks' ? 'pack' : target]
    this.press = {
      target,
      mode: 'pending',
      start: this.pointer.clone(),
      offset: this.pointer.clone().sub(origin),
      last: this.pointer.clone(),
      seconds: 0
    }
    this.dwell = 0
    this.stub = 0
    this.zone = 'hand'
    this.hoverNotch = null
    this.lidShut = false
    this.reversals.length = 0
    this.lastFastMove.set(0, 0)
    if (target === 'lighter') this.sound.lighter()
    this.wake()
  }

  /**
   * 动作做完了但鼠标还按着：留着这次按下，直到松手。
   * 按着的时候就让窗口穿透，系统会停发鼠标移动，看起来像卡死。
   */
  private finishPress(): void {
    if (this.press) this.press.mode = 'spent'
  }

  private updatePress(dt: number): void {
    const press = this.press
    if (!press || press.mode === 'spent') return
    press.seconds += dt
    const moved = this.pointer.distanceTo(press.start)

    if (press.target === 'cigarette') {
      this.updateCigarettePress(press, moved)
      return
    }
    if (press.target === 'mouth') {
      // 按住是慢慢呼，点一下是吐烟圈
      if (press.mode === 'pending' && press.seconds > T.ring.clickS && this.lungs.wantsExhale) press.mode = 'exhale'
      return
    }
    if (press.target === 'ash') {
      this.sweepAsh(press, moved, dt)
      return
    }

    if (press.mode === 'pending' && moved > T.dragPx) {
      press.mode = 'drag'
      // 从露出来的烟上往外拖：抽出一支，直接拿在手里
      if (press.target === 'sticks' && !this.cigarette) {
        if (this.canTake()) {
          this.takeCigarette()
          press.target = 'cigarette'
        } else this.finishPress()
        return
      }
      if (press.target === 'sticks') press.target = 'pack'
    }
    if (press.mode === 'drag' && press.target !== 'sticks') {
      this.at[press.target].copy(this.pointer).sub(press.offset)
      if (press.target === 'ashtray') {
        this.separate('ashtray')
        this.moveAshtray()
        this.clearLying()
      }
    }
  }

  private updateCigarettePress(press: Press, moved: number): void {
    const c = this.cigarette
    if (!c) {
      this.press = null
      return
    }
    if (press.mode === 'pending') {
      if (moved > T.dragPx) press.mode = 'drag'
      else if (press.seconds > (this.lungs.wantsExhale ? T.ring.clickS : T.holdS)) press.mode = this.lungs.wantsExhale ? 'exhale' : 'drag'
    }
    if (press.mode === 'exhale') {
      if (moved > T.exhaleDragPx) press.mode = 'drag'
      return
    }
    if (press.mode === 'pending') return

    const distance = this.mouthDistance()
    if (!c.atLips) {
      if (distance < T.mouth.enter && this.zone === 'hand' && c.sim.state !== 'dead') {
        c.atLips = true
        c.puffed = false
        c.planted = null
        press.start.copy(this.pointer)
      }
      return
    }
    // 抓着烟身哪里都能往外拿，所以还要看手真的动了多少
    if (distance > T.mouth.leave && moved > T.mouth.enter * 0.5 * Math.min(this.width, this.height)) {
      c.atLips = false
      press.mode = 'drag'
      this.softenEase()
      return
    }
    // 烟到了嘴边、手停稳了，就开始吸
    if (press.mode === 'drag' && c.sim.lit && this.closeness > 0.7 && this.velocity.length() < 12) press.mode = 'inhale'
  }

  private release(completed: boolean): void {
    const press = this.press
    if (!press) return
    // 已经插进去碾了几下才松手，就算灭了
    if (completed && this.stubbing && this.stub >= T.stubReleaseAt) {
      this.stubOut()
      this.press = null
      this.settle()
      this.updateHover()
      return
    }
    this.press = null
    this.snapped = false
    if (press.target === 'lighter' && !this.lidShut) this.sound.lighterClose()
    if (press.target === 'cigarette' && press.mode === 'drag' && !this.cigarette?.atLips) this.putDown()
    if (completed && press.mode === 'pending' && (press.target === 'pack' || press.target === 'sticks')) this.clickPack()
    if (completed && press.mode === 'pending' && press.target === 'mouth') this.blowRing()
    // 点一下烟：含着烟就吐个烟圈，否则抬手抽一口
    if (completed && press.mode === 'pending' && press.target === 'cigarette' && !this.blowRing()) this.toggleLips()
    if (completed && press.mode === 'pending' && press.target === 'ash') this.blowAsh()
    // 点一下烟灰缸：搁着的烟磕一下灰
    if (completed && press.mode === 'pending' && press.target === 'ashtray' && this.cigarette?.notch != null) {
      if (!this.cigarette.atLips) this.dropAsh()
    }
    if (press.mode === 'inhale' && this.cigarette) {
      this.cigarette.puffed = true
      this.lungs.releaseSoon()
    }
    this.dwell = 0
    this.stub = 0
    const prop = PROPS.find((p) => p === press.target)
    if (press.mode === 'drag' && prop) this.separate(prop)
    this.settle()
    this.updateHover()
  }

  // ————————————————————— 动作 —————————————————————

  private toggleLips(): void {
    const c = this.cigarette
    if (!c || c.planted || c.sim.state === 'dead') return
    if (!c.atLips) {
      c.atLips = true
      c.puffed = false
      this.puffSpot.copy(this.pointer)
    } else if (!c.sim.lit) c.atLips = false
    this.wake(3)
  }

  /** 嘴边没人抓着时自动走完：吸一口 → 手拿开 → 呼 → 放回原处。没点的烟就叼着等火。 */
  private updatePuff(dt: number): void {
    const c = this.cigarette
    if (!c?.atLips || !c.sim.lit) {
      this.autoPuff = 0
      return
    }
    if (this.autoPuff > 0) {
      if (this.closeness < 0.85) return
      this.autoPuff -= dt
      if (this.autoPuff > 0) return
      this.autoPuff = 0
      c.puffed = true
      this.lungs.releaseSoon()
      return
    }
    if (this.press?.target === 'cigarette' || this.lungs.smoke > 0) return
    if (c.puffed) c.atLips = false
    else this.autoPuff = T.mouth.puffS
  }

  private blowRing(): boolean {
    if (!this.lungs.blowRing()) return false
    this.rings.blow(this.mouth, this.scale)
    this.sound.ring()
    this.wake(5)
    return true
  }

  /** 没点就折断。 */
  private snapCigarette(): void {
    const c = this.cigarette
    if (!c) return
    const { root } = c.view
    const axis = UP.clone().applyQuaternion(root.quaternion)
    for (const [i, { root: half, middle }] of createHalves().entries()) {
      half.position.copy(root.position).addScaledVector(axis, middle)
      half.quaternion.copy(root.quaternion)
      this.scene.add(half)
      const sign = i === 0 ? -1 : 1
      this.halves.push({
        root: half,
        velocity: axis.clone().multiplyScalar(sign * 12).add(new THREE.Vector3(0, 22, 0)),
        spin: new THREE.Vector3(2 + Math.random() * 3, 0, sign * 5),
        life: 4
      })
    }
    this.ash.spawn(root.position.clone().addScaledVector(axis, 5.3), 40, 0.13, 26, 24, new THREE.Color(0x8a5422))
    this.sound.snap()
    this.finishPress()
    this.removeCigarette()
    this.updateHover()
  }

  private updateHalves(dt: number): void {
    for (const half of this.halves) {
      const { root, velocity, spin } = half
      half.life -= dt
      if (root.position.y > T.radiusCm || velocity.y > 0) {
        velocity.y -= 220 * dt
        root.position.addScaledVector(velocity, dt)
        root.rotation.x += spin.x * dt
        root.rotation.z += spin.z * dt
      } else {
        // 落地后放平
        root.position.y = T.radiusCm
        const axis = UP.clone().applyQuaternion(root.quaternion).setY(0)
        if (axis.lengthSq() < 0.01) axis.copy(LYING)
        root.quaternion.slerp(new THREE.Quaternion().setFromUnitVectors(UP, axis.normalize()), Math.min(1, dt * 18))
      }
      root.scale.setScalar(THREE.MathUtils.clamp(half.life / 0.5, 0.001, 1))
      if (half.life <= 0) this.disposeButt(root)
    }
    this.halves = this.halves.filter((half) => half.life > 0)
  }

  private clickPack(): void {
    if (!this.cigarette) {
      if (this.canTake()) this.takeCigarette()
    } else if (this.cigarette.sim.pristine) this.returnCigarette()
    else if (!this.cigarette.sim.lit) {
      // 半支不要了，换一支新的
      if (!this.canTake()) return
      this.dropButt()
      this.takeCigarette()
    }
  }

  /** 今天的抽完了，盒子就是空的；烟灰缸满了会晃一晃，倒掉才能再拿。 */
  private canTake(): boolean {
    const full = this.butts.length >= T.tray.fullButts
    if (this.habit.left > 0 && !full) return true
    if (full) this.shake = 1.6
    if (this.habit.left === 0) this.pack.showNote(this.habit.tomorrow)
    this.sound.rest()
    this.wake(2)
    return false
  }

  private addCigarette(sim: Cigarette): NonNullable<App['cigarette']> {
    const view = new CigaretteView()
    view.update(sim, this.time)
    this.scene.add(view.root)
    this.cigarette = { sim, view, notch: null, lying: this.besidePack(), planted: null, atLips: false, puffed: false }
    return this.cigarette
  }

  private takeCigarette(): void {
    const { view } = this.addCigarette(new Cigarette())
    view.root.position.copy(this.pack.root.position).setY(5)
    this.habit.take()
    this.pack.setLeft(this.habit.left)
    this.sound.pull()
  }

  private returnCigarette(): void {
    this.habit.giveBack()
    this.pack.setLeft(this.habit.left)
    this.sound.pull()
    this.removeCigarette()
  }

  /** 松手：烟灰缸附近就搁上去，否则平放在原地。 */
  private putDown(): void {
    const c = this.cigarette
    if (!c) return
    c.planted = null
    this.updateZone()
    if (c.sim.pristine && this.zone === 'hand') {
      this.toWorld(this.pointer)
      if (this.raycaster.intersectObject(this.pack.root, true).length > 0) return this.returnCigarette()
    }
    // 光标在缸外，但烟身会压到缸上，也算搁上去，否则烟会从缸壁里穿过去
    const lying = this.toPx(c.view.root.position)
    const across = this.lyingOffset(this.toWorld(lying, T.radiusCm), 'ashtray').length() < FOOTPRINT.ashtray + 0.5
    if (this.zone !== 'hand' || across) {
      if (c.sim.state === 'dead') {
        this.dropAsh(undefined, true)
        this.addButt(c.sim.remainingMm, this.offsetInBowl(2.8))
        this.removeCigarette()
      } else {
        c.notch = this.ashtray.nearestNotch(this.toWorld(this.pointer, Ashtray.rimY), this.hoverNotch)
        this.ease = 0
      }
      this.sound.rest()
      return
    }
    c.notch = null
    c.lying.copy(lying)
    this.sound.rest()
  }

  private moveAshtray(): void {
    const next = this.toWorld(this.at.ashtray)
    const delta = next.clone().sub(this.ashtray.center)
    if (delta.lengthSq() < 1e-8) return
    this.ashtray.root.position.copy(next)
    this.ash.carry(delta)
    // 搁着的烟是缸的一部分，要一起走，不能靠缓动去追
    const c = this.cigarette
    if (c && !c.atLips && (c.notch !== null || c.planted) && this.press?.target !== 'cigarette') {
      c.view.root.position.add(delta)
    }
  }

  private stubOut(): void {
    const c = this.cigarette
    if (!c) return
    const offset = this.stubAt.clone()
    const at = offset.clone().add(this.ashtray.center).setY(Ashtray.floorY + 0.3)
    c.sim.extinguish()
    if (c.sim.state === 'out') {
      // 还剩一截：就这么插在缸里，等会儿可以接着点
      c.planted = offset
      c.notch = null
    } else this.addButt(c.sim.remainingMm, offset)
    this.ash.spawn(at, 26, 0.16, 22, 30)
    this.sparks.spawn(at, 26, 0.09, 60, 50)
    const uv = this.toUv(this.toPx(at))
    const unit = this.scale / this.height
    this.smoke.addDensity(uv, uv, 1.3, 0.9 * unit, false)
    this.smoke.addVelocity(uv, uv, 0, 18 * unit, 1.4 * unit)
    this.sound.out()
    this.stubWisp = { offset, left: T.stubWispS }
    this.shake = 1
    this.finishPress()
    if (c.sim.state === 'dead') this.removeCigarette()
    this.updateHover()
    this.livelyUntil = performance.now() + (T.stubWispS + 2) * 1000
    // 等烟散完再停止绘制，免得残烟定在半空
    this.wake(12)
  }

  /** 把当前这支丢进缸里，落点随机。 */
  private dropButt(): void {
    if (!this.cigarette) return
    this.dropAsh(undefined, true)
    const angle = Math.random() * Math.PI * 2
    const offset = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle)).multiplyScalar(1.6)
    this.addButt(this.cigarette.sim.remainingMm, offset)
    this.removeCigarette()
  }

  /** offset 是相对烟灰缸中心的位置；烟头挂在缸上，跟着一起拖。 */
  private addButt(remainingMm: number, offset: THREE.Vector3): void {
    const { root, length } = createButt(remainingMm)
    const out = offset.clone().setY(0)
    const r = out.length()
    if (r < 0.4) out.set(Math.random() - 0.5, 0, Math.random() - 0.5)
    out.normalize()
    // 转着圈找一个不压到别的烟头的角度；都放不下就摞在上面
    let best = { gap: -Infinity, position: new THREE.Vector3(), direction: out }
    for (let i = 0; i < 24 && best.gap < 0.8; i++) {
      const turn = Math.ceil(i / 2) * (i % 2 ? 1 : -1) * (Math.PI / 12) + (Math.random() - 0.5) * 0.1
      const place = this.buttPlace(length, r, out.clone().applyAxisAngle(UP, turn))
      const gap = this.buttGap(place.position, place.direction, length)
      if (gap > best.gap) best = { gap, ...place }
    }
    for (let i = 0; i < 6 && best.gap < 0.7; i++) {
      best.position.y += 0.25
      best.gap = this.buttGap(best.position, best.direction, length)
    }
    root.position.copy(best.position)
    root.quaternion.setFromUnitVectors(UP, best.direction)
    root.userData.length = length
    root.userData.remainingMm = remainingMm
    this.ashtray.root.add(root)
    this.butts.push(root)
    if (this.butts.length > MAX_BUTTS) this.disposeButt(this.butts.shift()!)
    this.saveButts()
  }

  /** 烟头不会自己消失，关掉再开也还在。 */
  private saveButts(): void {
    const saved = this.butts.map((butt) => [
      butt.userData.remainingMm as number,
      ...butt.position.toArray(),
      ...butt.quaternion.toArray()
    ])
    localStorage.setItem(BUTTS_KEY, JSON.stringify(saved))
  }

  /** 正抽着的那支和散落的灰，关掉再开也还在。 */
  private persist(): void {
    const ash = this.ash.save()
    if (ash) localStorage.setItem(ASH_KEY, JSON.stringify(ash))
    const c = this.cigarette
    if (!c) return
    const { state, burntMm, ashMm, singed } = c.sim
    const saved = JSON.stringify({
      state,
      burntMm,
      ashMm,
      singed,
      notch: c.notch,
      planted: c.planted?.toArray() ?? null,
      lying: [c.lying.x / this.width, c.lying.y / this.height]
    })
    if (saved === this.savedCigarette) return
    this.savedCigarette = saved
    localStorage.setItem(CIGARETTE_KEY, saved)
  }

  private loadAsh(): void {
    try {
      this.ash.load(JSON.parse(localStorage.getItem(ASH_KEY) ?? '[]'))
    } catch {
      // 存坏了就当桌面是干净的
    }
  }

  private loadCigarette(): void {
    try {
      const saved = JSON.parse(localStorage.getItem(CIGARETTE_KEY) ?? 'null') as Record<string, unknown> | null
      const sim = saved && Cigarette.restore(saved)
      if (!saved || !sim) return
      const c = this.addCigarette(sim)
      const numbers = (value: unknown, length: number): value is number[] =>
        Array.isArray(value) && value.length === length && value.every(Number.isFinite)
      if (numbers(saved.lying, 2)) c.lying.set(saved.lying[0] * this.width, saved.lying[1] * this.height)
      if (numbers(saved.planted, 3) && sim.state === 'out') c.planted = new THREE.Vector3().fromArray(saved.planted)
      else if (typeof saved.notch === 'number') c.notch = saved.notch
      const pose = this.cigarettePose()
      c.view.root.position.copy(pose.position)
      c.view.root.quaternion.setFromUnitVectors(UP, pose.direction)
      this.settle()
    } catch {
      // 存坏了就当没有这支
    }
  }

  private loadButts(): void {
    try {
      const saved = JSON.parse(localStorage.getItem(BUTTS_KEY) ?? '[]') as number[][]
      for (const values of saved.slice(-MAX_BUTTS)) {
        if (values.length !== 8 || !values.every(Number.isFinite)) continue
        const { root, length } = createButt(values[0])
        root.position.fromArray(values, 1)
        root.quaternion.fromArray(values, 4)
        root.userData.length = length
        root.userData.remainingMm = values[0]
        this.ashtray.root.add(root)
        this.butts.push(root)
      }
    } catch {
      // 存坏了就当缸是空的
    }
  }

  /** 把缸里的东西倒出屏幕。everything 时桌面上的灰也一起清掉。 */
  private dumpTray(everything = false): void {
    const c = this.cigarette
    const stub = c?.planted && this.press?.target !== 'cigarette' ? c : null
    this.ash.dump(SCREEN_DOWN, DUMP_LIFT, everything)
    this.stubWisp = null
    const drop = (root: THREE.Group, position: THREE.Vector3): void => {
      root.position.copy(position).add(DUMP_LIFT)
      // 抬高后影子会落到别处，不要了
      root.traverse((o) => (o.castShadow = false))
      this.scene.add(root)
      this.falling.push({
        root,
        velocity: SCREEN_UP.clone()
          .multiplyScalar(12 + Math.random() * 26)
          .add(new THREE.Vector3((Math.random() - 0.5) * 34, 0, 0)),
        spin: new THREE.Vector3((Math.random() - 0.5) * 14, 0, (Math.random() - 0.5) * 14)
      })
    }
    for (const butt of this.butts) drop(butt, butt.getWorldPosition(new THREE.Vector3()))
    if (stub) {
      const { root } = createButt(stub.sim.remainingMm)
      root.quaternion.copy(stub.view.root.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI))
      drop(root, stub.view.tip(new THREE.Vector3()))
      this.removeCigarette()
    }
    this.butts = []
    this.saveButts()
    // 搁着的烟不跟着倾，缸也就不倾，免得穿过去
    if (c?.notch == null || c.atLips) this.tilt = 1
    const uv = this.toUv(this.at.ashtray)
    const unit = this.scale / this.height
    this.smoke.addDensity(uv, uv, 0.5, 2 * unit, false)
    this.smoke.addVelocity(uv, uv, 0, -16 * unit, 3 * unit)
    this.sound.dump()
    this.wake(12)
  }

  private updateFalling(dt: number): void {
    this.falling = this.falling.filter(({ root, velocity, spin }) => {
      velocity.addScaledVector(SCREEN_DOWN, 220 * dt)
      root.position.addScaledVector(velocity, dt)
      root.rotation.x += spin.x * dt
      root.rotation.z += spin.z * dt
      if (this.toPx(root.position).y < this.height + 6 * this.scale) return true
      this.disposeButt(root)
      return false
    })
    this.tilt = Math.max(0, this.tilt - dt / 0.6)
    this.ashtray.setTilt(Math.sin(this.tilt * Math.PI))
  }

  /** 真的对着麦克风吹：嘴里没烟时，把桌面上的灰吹走。 */
  private blowWithMic(dt: number): void {
    const { strength } = this.breath
    if (strength < T.sweep.micStrength || this.lungs.smoke > 0) return
    const mouth = this.toWorld(new THREE.Vector2(this.width / 2, this.height * 1.1))
    const lifted = this.ash.gust(mouth, strength, dt)
    if (!lifted) return
    const uv = this.toUv(this.toPx(lifted))
    const unit = this.scale / this.height
    this.smoke.addDensity(uv, uv, 0.06, 0.9 * unit, false)
    this.smoke.addVelocity(uv, uv, 0, 16 * unit, 2 * unit)
    this.wake(8)
  }

  /** 烟头朝某个方向放时的位置：长的滤嘴搭在缸沿上，短的整支平躺在缸底。 */
  private buttPlace(length: number, r: number, out: THREE.Vector3): { position: THREE.Vector3; direction: THREE.Vector3 } {
    const base = Ashtray.floorY + T.radiusCm
    const toRim = 5.2 - r
    if (length > toRim + 0.6) {
      const rise = Math.atan2(Ashtray.rimY + T.radiusCm * 1.25 - base, toRim)
      const position = out.clone().multiplyScalar(r).setY(base)
      return { position, direction: out.clone().multiplyScalar(Math.cos(rise)).setY(Math.sin(rise)) }
    }
    return { position: out.clone().multiplyScalar(Math.min(r, 3.8 - length)).setY(base), direction: out }
  }

  /** 这样放离最近的烟头（中心线之间）多远。 */
  private buttGap(position: THREE.Vector3, direction: THREE.Vector3, length: number): number {
    let gap = Infinity
    const line = new THREE.Line3()
    const point = new THREE.Vector3()
    const nearest = new THREE.Vector3()
    for (const other of this.butts) {
      const axis = UP.clone().applyQuaternion(other.quaternion)
      line.start.copy(other.position)
      line.end.copy(other.position).addScaledVector(axis, other.userData.length as number)
      for (let i = 0; i <= 12; i++) {
        point.copy(position).addScaledVector(direction, (length * i) / 12)
        gap = Math.min(gap, line.closestPointToPoint(point, true, nearest).distanceTo(point))
      }
    }
    return gap
  }

  private disposeButt(butt: THREE.Group): void {
    butt.removeFromParent()
    butt.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose()
    })
  }

  private removeCigarette(): void {
    this.cigarette?.view.dispose()
    this.cigarette = null
    this.previousEmber = null
    this.savedCigarette = ''
    localStorage.removeItem(CIGARETTE_KEY)
    this.wake(2)
  }

  /** 烟的样子跟上燃烧状态。灰往下垂，平放在桌面上时有桌面托着。 */
  private refreshCigarette(): void {
    const c = this.cigarette
    if (!c) return
    const near = c.atLips || this.nearLips
    const flat = !near && c.notch === null && !c.planted && this.press?.target !== 'cigarette'
    c.view.update(c.sim, this.time, flat ? null : near ? SCREEN_DOWN : DOWN)
  }

  /** 嘴边的烟用另一个镜头画，换算成桌面上屏幕位置相同的一点。 */
  private overTable(world: THREE.Vector3): THREE.Vector3 {
    return this.nearLips ? this.toWorld(this.cigarettePx(world), 4) : world
  }

  /** intoTray：不管烟在哪，灰都落进缸里。 */
  private dropAsh(lengthMm = this.cigarette?.sim.dropAsh() ?? 0, intoTray = false): void {
    if (!this.cigarette || lengthMm < 0.3) return
    const { view } = this.cigarette
    this.refreshCigarette()
    const at = this.overTable(view.tip(new THREE.Vector3()))
    // 烟在缸上方弹，灰就落进缸里，不用对准
    const resting = this.cigarette.notch !== null && !this.cigarette.atLips && this.press?.target !== 'cigarette'
    const caught = intoTray || resting || (this.draggingCigarette && this.trayDistance() < T.tray.restLeave)
    this.tap = 1
    if (lengthMm >= T.ashChunkMm) {
      // 整截断下来，从烟头前面往下掉
      const axis = UP.clone().applyQuaternion(view.root.quaternion)
      const from = this.nearLips ? at : at.clone().addScaledVector(axis, lengthMm / 20)
      const to = from.clone()
      if (caught) {
        to.sub(this.ashtray.center).setY(0).clampLength(0, 2.2).add(this.ashtray.center)
        // 从缸外进来的，得先高过缸沿
        if (from.distanceTo(to.clone().setY(from.y)) > 1.5) from.y = Math.max(from.y, Ashtray.rimY + 1.5)
      }
      this.chunks.drop(from, to, view.root.quaternion, lengthMm, view.root.scale.x)
      return
    }
    if (caught) {
      const inside = at.clone().sub(this.ashtray.center).setY(0).clampLength(0, 2.6).add(this.ashtray.center)
      at.set(inside.x, Math.max(at.y, Ashtray.floorY + 1), inside.z)
    }
    this.ash.spawn(at, Math.min(34, Math.ceil(4 + lengthMm * 1.6)), 0.1 + Math.min(lengthMm, 14) * 0.012, 14, 4)
    this.sound.ash(caught ? this.trayStyle : null)
  }

  /** 按住桌面上的灰或焦痕拖：像用手掌扫，灰扫到缸边就进缸、扫出屏幕就没了；焦痕来回擦几下就没了。 */
  private sweepAsh(press: Press, moved: number, dt: number): void {
    if (press.mode === 'pending') {
      if (moved <= T.dragPx) return
      press.mode = 'drag'
    }
    if (press.last.equals(this.pointer)) return
    const from = this.toWorld(press.last)
    const to = this.toWorld(this.pointer)
    const wiped = this.scorch.wipe(from, to)
    const { pushed, caught } = this.ash.sweep(from, to, (p) => {
      const { x, y } = this.toPx(p)
      return x < 4 || y < 4 || x > this.width - 4 || y > this.height - 4
    })
    press.last.copy(this.pointer)
    if (caught > 0) this.sound.ash(this.trayStyle)
    if ((pushed > 0 || wiped) && Math.random() < dt * 14) this.sound.sweep()
  }

  /** 点一下桌面上的灰：吹散，扬起一点尘。 */
  private blowAsh(): void {
    const at = this.toWorld(this.pointer)
    // 只点在焦痕上，没有灰可吹
    if (!this.ash.near(at, T.sweep.blowCm)) return
    this.ash.blow(at)
    const uv = this.toUv(this.pointer)
    const unit = this.scale / this.height
    this.smoke.addDensity(uv, uv, 0.35, 1.2 * unit, false)
    this.smoke.addVelocity(uv, uv, 0, 14 * unit, 2.5 * unit)
    this.sound.puff()
    this.wake(12)
  }

  private offsetInBowl(maxRadius: number): THREE.Vector3 {
    return this.toWorld(this.pointer, Ashtray.floorY).sub(this.ashtray.center).setY(0).clampLength(0, maxRadius)
  }

  // ————————————————————— 姿势 —————————————————————

  private get puffing(): boolean {
    return this.press?.mode === 'inhale' || (this.autoPuff > 0 && this.closeness > 0.85)
  }

  /** 吸完了，手把烟从嘴边拿开，正含着或呼着 */
  private get aside(): boolean {
    const mode = this.press?.target === 'cigarette' ? this.press.mode : null
    return this.lungs.smoke > 0 && !this.puffing && (mode === null || mode === 'pending' || mode === 'exhale')
  }

  private get draggingCigarette(): boolean {
    return this.press?.target === 'cigarette' && this.press.mode === 'drag' && !this.cigarette?.atLips
  }

  private get stubbing(): boolean {
    return this.draggingCigarette && this.zone === 'bowl' && this.dwell >= T.stubDwellS + T.stubLowerS
  }

  /** 光标相对烟灰缸在哪一区。进入和离开用不同的距离，手抖不会来回切。 */
  private updateZone(): void {
    const t = T.tray
    const r = this.trayDistance()
    const before = this.zone
    const bowl = r < (this.stubbing ? t.pullOut : before === 'bowl' ? t.bowlLeave : t.bowlEnter)
    const rest = r < (before === 'hand' ? t.restEnter : t.restLeave)
    this.zone = bowl && this.cigarette?.sim.lit ? 'bowl' : rest ? 'rest' : 'hand'
    // 靠近缸时姿势本来就是渐变的，只有进出缸里才需要放慢
    if (this.zone !== before && (this.zone === 'bowl' || before === 'bowl')) this.softenEase()
    if (r >= t.restLeave) {
      this.hoverNotch = null
      return
    }
    const notch = this.ashtray.nearestNotch(this.toWorld(this.pointer, Ashtray.rimY), this.hoverNotch)
    if (this.zone !== 'bowl' && this.hoverNotch !== null && notch !== this.hoverNotch) this.softenEase()
    this.hoverNotch = notch
  }

  /** 姿势要变一大截：先放慢一点再跟手，但不至于顿住。 */
  private softenEase(): void {
    this.ease = Math.min(this.ease, 0.4)
  }

  private cigarettePose(): Pose {
    const { view, sim, notch, lying, planted, atLips } = this.cigarette!

    if (atLips && this.aside) {
      const [right, down] = T.mouth.asideCm
      const direction = TO_CAMERA.clone()
        .multiplyScalar(-0.45)
        .addScaledVector(SCREEN_UP, 0.8)
        .add(new THREE.Vector3(-0.4, 0, 0))
        .normalize()
      const position = LIPS_FOCUS.clone().addScaledVector(SCREEN_UP, -down).addScaledVector(direction, -8)
      position.x += right
      return { position, direction }
    }

    if (atLips) {
      // 叼着：滤嘴朝自己，烟头朝前微微翘起，随呼吸轻轻起伏
      const tilt = THREE.MathUtils.degToRad(T.mouth.tiltDeg + Math.sin(this.time * 1.4) * 0.8 + sim.draw * 2)
      const direction = TO_CAMERA.clone()
        .multiplyScalar(-Math.cos(tilt))
        .addScaledVector(SCREEN_UP, Math.sin(tilt))
        .add(new THREE.Vector3(-0.07, 0, 0))
        .normalize()
      const half = ((T.filterMm + T.tobaccoMm) / 20) * T.mouth.zoom
      return { position: LIPS_FOCUS.clone().addScaledVector(direction, -half - sim.draw * 1.6), direction }
    }

    if (this.draggingCigarette) {
      if (this.zone === 'bowl' && sim.lit) {
        const pressing = this.stubbing
        // 斜拿着悬在缸上 → 慢慢竖起来往下 → 插到底，一路连续
        const down = THREE.MathUtils.smoothstep(this.dwell, T.stubDwellS, T.stubDwellS + T.stubLowerS)
        const tip = (pressing ? this.stubAt.clone() : this.offsetInBowl(2.8)).add(this.ashtray.center)
        tip.y = THREE.MathUtils.lerp(3, Ashtray.floorY + 0.15, down)
        const sway = pressing ? 0.16 : 0
        const direction = new THREE.Vector3(-0.7, -0.4, -0.5)
          .lerp(new THREE.Vector3(-0.3, -0.9, -0.28), down)
          .add(new THREE.Vector3(Math.sin(this.stubAngle) * sway, 0, Math.cos(this.stubAngle) * sway))
          .normalize()
        const length = view.length * (pressing ? 1 - this.stub * 0.16 : 1)
        return { position: tip.addScaledVector(direction, -length), direction }
      }
      // 夹在指间：手快速移动时烟头会拖在后面
      const lag = this.velocity.clone().clampLength(0, 60).divideScalar(60)
      const direction = new THREE.Vector3(-0.75 - lag.x * 0.35, 0.3, -0.6 + lag.y * 0.35).normalize()
      const position = this.toWorld(this.pointer, this.carryHeight(this.pointer, null, 4.2)).addScaledVector(direction, -1.8)
      if (this.hoverNotch !== null && sim.state !== 'dead') {
        // 越靠近缸越像搁上去的样子，松手就落下。中途烟头略抬，从缸沿上面转过去
        const near = 1 - THREE.MathUtils.smoothstep(this.trayDistance(), T.tray.alignCm, T.tray.restLeave)
        const rest = this.ashtray.restPose(this.hoverNotch)
        rest.position.y += 1.1
        const arch = 4 * near * (1 - near)
        position.lerp(rest.position, near).y += arch * 0.8
        direction.lerp(rest.direction, near).y += arch * 0.35
        direction.normalize()
      }
      return { position, direction }
    }

    if (planted) {
      const direction = new THREE.Vector3(-0.3, -0.9, -0.28).normalize()
      const tip = planted.clone().add(this.ashtray.center).setY(Ashtray.floorY + 0.15)
      return { position: tip.addScaledVector(direction, -view.length * 0.84), direction }
    }
    if (notch !== null) return this.ashtray.restPose(notch)
    return { position: this.toWorld(lying, T.radiusCm), direction: LYING }
  }

  private moveObjects(dt: number): void {
    const c = this.cigarette
    if (c) {
      if (this.draggingCigarette) this.updateZone()
      this.ease = Math.min(1, this.ease + dt / T.tray.easeS)
      const pose = this.cigarettePose()
      // 抬手、放下要看得见过程；拖着走时要跟手
      const lifting = c.atLips || (this.nearLips && !this.draggingCigarette)
      const rate = 1 - Math.exp(-dt * (lifting ? T.mouth.moveRate : THREE.MathUtils.lerp(5, 20, this.ease ** 2)))
      this.tap *= Math.exp(-dt * 11)
      pose.direction.y -= this.tap * 0.35
      pose.direction.normalize()
      c.view.root.position.lerp(pose.position, rate)
      const turn = new THREE.Quaternion().setFromUnitVectors(UP, pose.direction)
      // 插在缸里时，烟身跟着手拧
      if (this.stubbing) turn.multiply(new THREE.Quaternion().setFromAxisAngle(UP, this.stubAngle))
      c.view.root.quaternion.slerp(turn, rate)
      const zoom = c.atLips ? T.mouth.zoom : 1
      c.view.root.scale.setScalar(THREE.MathUtils.lerp(c.view.root.scale.x, zoom, 1 - Math.exp(-dt * (lifting ? T.mouth.moveRate : 12))))
      c.view.root.updateMatrixWorld(true)
    }
    this.updateLipsCamera(dt)

    const lift = (target: Target): number => (!this.press && this.hover === target ? 0.3 : 0)
    // 拿起来的东西沿视线抬高：屏幕上位置不变，但从别的东西上面越过去
    const held = (prop: Prop): number =>
      this.press?.target === prop && this.press.mode === 'drag' ? this.carryHeight(this.at[prop], prop, 1) : 0
    const packTarget = this.toWorld(this.at.pack, held('pack'))
    packTarget.y += Math.max(lift('pack'), lift('sticks'))
    this.pack.root.position.lerp(packTarget, 1 - Math.exp(-dt * 25))
    const using = this.press ? this.press.target : this.hover
    // 拿着没点的烟靠近时也翻开，好放回去
    const returning =
      this.draggingCigarette && c?.sim.pristine === true && this.pointer.distanceTo(this.at.pack) < 9 * this.scale
    this.pack.update(dt, using === 'pack' || using === 'sticks' || returning)

    const lighterTarget = this.toWorld(this.at.lighter, held('lighter'))
    lighterTarget.y += lift('lighter')
    this.updateIgnition(dt, lighterTarget)
    this.lighter.root.position.lerp(lighterTarget, 1 - Math.exp(-dt * 25))
    // 给叼着的烟点火时，打火机也一起凑近
    const lighterZoom = this.snapped && c?.atLips ? 2 : 1
    this.lighter.root.scale.setScalar(THREE.MathUtils.lerp(this.lighter.root.scale.x, lighterZoom, 1 - Math.exp(-dt * 14)))
    const burning = (this.press?.target === 'lighter' && !this.lidShut) || this.lighting
    this.lighter.update(dt, this.time, burning, this.lighting ? 0 : this.velocity.x * 0.012, this.camera)
  }

  /** 点火。靠近就吸附，不要求对准；拿火凑烟、拿烟凑火都行。 */
  private updateIgnition(dt: number, lighterTarget: THREE.Vector3): void {
    const c = this.cigarette
    const wasLighting = this.lighting
    this.lighting = false
    if (!c || !c.sim.lightable) {
      this.snapped = false
      return
    }
    const tip = c.view.tip(new THREE.Vector3())
    const tipPx = this.cigarettePx(tip)
    const flamePx = this.toPx(lighterTarget.clone().add(this.flameOffset()))

    if (this.press?.target === 'lighter') {
      const distance = Math.min(tipPx.distanceTo(flamePx), tipPx.distanceTo(this.pointer)) / this.scale
      // 合着盖子凑到烟头边，自己打开：点烟不能被花式耽误
      if (this.lidShut && distance < T.igniteSnapCm) {
        this.lidShut = false
        this.sound.lighter()
      }
      this.snapped = distance < (this.snapped ? T.igniteUnsnapCm : T.igniteSnapCm)
      if (!this.snapped) return
      if (c.planted) {
        // 烟头埋在灰里点不着：先把它拔出来搁到缸沿上
        c.notch = this.ashtray.nearestNotch(this.toWorld(this.pointer, Ashtray.rimY))
        c.planted = null
        this.sound.rest()
      }
      // 火苗贴住烟头；再朝镜头方向抬到缸沿以上，屏幕上的位置不变
      lighterTarget.copy(this.toWorld(tipPx, T.radiusCm)).addScaledVector(this.flameOffset(), -this.lighter.root.scale.x)
      lighterTarget.addScaledVector(TO_CAMERA, Math.max(0, Ashtray.rimY + 0.4 - lighterTarget.y) / TO_CAMERA.y)
      this.lighting = true
    } else if (this.draggingCigarette) {
      const distance = Math.min(tipPx.distanceTo(flamePx), this.pointer.distanceTo(flamePx)) / this.scale
      this.lighting = distance < (wasLighting ? T.igniteCigaretteLeaveCm : T.igniteCigaretteCm)
      if (this.lighting && !wasLighting) this.sound.lighter()
    }

    if (this.lighting && this.lighter.power > 0.5 && c.sim.applyFlame(dt, c.atLips)) this.sound.catchFire()
  }

  private flameOffset(): THREE.Vector3 {
    return Lighter.flameAt.clone().applyQuaternion(this.lighter.root.quaternion)
  }

  // ————————————————————— 每帧 —————————————————————

  private wake(seconds = 1): void {
    this.awakeUntil = Math.max(this.awakeUntil, performance.now() + seconds * 1000)
    if (this.running) return
    this.running = true
    this.lastFrame = performance.now()
    this.lastClock = Date.now()
    requestAnimationFrame(this.frame)
  }

  /** 没有动静时完全停止绘制，常驻桌面不耗电。 */
  private get busy(): boolean {
    const sim = this.cigarette?.sim
    return (
      this.press !== null ||
      this.lungs.smoke > 0 ||
      (sim !== undefined && (sim.lit || sim.heat > 0.02)) ||
      this.lighter.power > 0.02 ||
      this.ash.busy ||
      this.chunks.busy ||
      this.sparks.busy ||
      this.halves.length > 0 ||
      this.falling.length > 0 ||
      this.scorch.busy ||
      this.rings.busy ||
      this.pack.noteOut ||
      performance.now() < this.awakeUntil
    )
  }

  private frame = (now: number): void => {
    if (!this.busy) {
      this.running = false
      return
    }
    requestAnimationFrame(this.frame)
    // 只是搁着烧的时候 30 帧足够
    const calm = !this.press && now > this.livelyUntil && !this.ash.busy && !this.chunks.busy && !this.sparks.busy && !this.nearLips && !this.cigarette?.atLips && this.lungs.smoke === 0 && this.shake < 0.01 && !this.rings.busy && this.halves.length === 0 && this.falling.length === 0 && this.tilt === 0 && this.breath.strength < 0.05
    if (calm && now - this.lastFrame < 30) return

    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrame) / 1000))
    this.lastFrame = now
    this.time += dt
    // 燃烧用系统时钟：收起窗口、合盖休眠期间的时间也算数
    const clock = Date.now()
    const elapsed = Math.max(0, (clock - this.lastClock) / 1000)
    this.lastClock = clock

    this.trackPointer(dt)
    this.updatePress(dt)
    this.updatePuff(dt)
    this.breath.update(dt)
    this.moveObjects(dt)
    this.burn(elapsed)
    this.detectFlick()
    this.updateStub(dt)

    const c = this.cigarette
    const inhaling = this.puffing && c?.sim.lit === true
    if (inhaling) this.mouth.copy(this.cigarettePx(c.view.root.position))
    this.lungs.update(dt, c?.sim.draw ?? 0, inhaling, this.press?.mode === 'exhale', this.breath.strength)

    // 吸得用力，烟头偶尔蹦一粒火星
    if (inhaling && c.sim.draw > 0.6 && Math.random() < dt * T.drawSparks) {
      this.sparks.spawn(this.overTable(c.view.ember(new THREE.Vector3())), 1 + Math.round(Math.random()), 0.09, 34, 45)
    }
    const landed = this.chunks.update(dt)
    if (landed) this.sound.ash(landed === 'tray' ? this.trayStyle : null)
    this.ash.update(dt)
    this.sparks.update(dt)
    this.updateHalves(dt)
    this.updateFalling(dt)
    this.scorch.update(dt)
    this.blowWithMic(dt)
    if (this.rings.update(dt, this.scale)) this.sound.ring()
    this.updateHover()
    this.sound.update(dt, {
      draw: inhaling ? c.sim.draw : 0,
      burning: c?.sim.lit ?? false,
      flame: this.lighter.power,
      // 真的在对着麦克风吹时，不用再放一遍呼气声
      breath: this.breath.strength > 0.05 ? 0 : this.lungs.exhaling * THREE.MathUtils.lerp(0.6, 1.25, this.lungs.depth)
    })

    this.updateGlow()
    this.emitSmoke(dt)
    this.smoke.step(dt)
    this.draw(dt)
    this.updateRing()
  }

  private trackPointer(dt: number): void {
    const moved = this.pointer.clone().sub(this.previousPointer)
    // 光标刚从屏幕外进来，不算移动
    const jumped = this.previousPointer.x < -500 || this.pointer.x < -500
    const v = jumped ? new THREE.Vector2() : new THREE.Vector2(moved.x, -moved.y).divideScalar(dt * this.scale)
    this.velocity.lerp(v, Math.min(1, dt * 30))
    if (v.length() > 3) {
      const push = v.clone().clampLength(0, 90).multiplyScalar((this.scale / this.height) * Math.min(1, dt * 6) * 0.35)
      const from = this.toUv(this.previousPointer)
      this.smoke.addVelocity(from, this.toUv(this.pointer), push.x, push.y, (1.6 * this.scale) / this.height)
    }
    this.previousPointer.copy(this.pointer)
  }

  /** 还在手里、嘴边，或正往缸沿上放：这时灰能撑得更长，免得落在半路的桌面上。 */
  private holding(c: NonNullable<App['cigarette']>): boolean {
    if (c.atLips || this.nearLips || this.press?.target === 'cigarette') return true
    return c.notch !== null && c.view.root.position.distanceTo(this.ashtray.restPose(c.notch).position) > 1
  }

  private burn(elapsed: number): void {
    const c = this.cigarette
    if (!c) return
    // 火苗正凑着烟头，点火进度由 updateIgnition 推进
    if (this.lighting && c.sim.lightable) {
      this.refreshCigarette()
      return
    }
    const before = c.sim.burntMm
    const { brokenAshMm, burntOut, caught } = c.sim.advance(elapsed, elapsed < 1 && this.puffing, this.holding(c))
    if (caught) this.sound.catchFire()
    if (c.sim.burntMm > before) {
      this.habit.burn(c.sim.burntMm - before)
      this.ashtray.setStain(this.habit.stain)
    }
    this.refreshCigarette()
    if (c.sim.lit) this.scorchTable(elapsed)
    for (const mm of brokenAshMm) this.dropAsh(mm)
    if (!burntOut) return
    c.atLips = false

    // 正拿着抽到头了：松手会放回原处，再由人丢进缸里
    if (this.press?.target === 'cigarette') {
      if (this.press.mode !== 'drag') this.finishPress()
      return
    }
    if (c.notch !== null) {
      this.dropButt()
      this.updateHover()
    }
  }

  /** 点着的烟平放在桌面上：火头烫着的地方慢慢烧焦。 */
  private scorchTable(elapsed: number): void {
    const c = this.cigarette
    if (!c || c.notch !== null || c.planted || c.atLips || this.nearLips || this.press?.target === 'cigarette') return
    const ember = c.view.ember(new THREE.Vector3())
    // 还没落到桌面上
    if (ember.y > T.radiusCm + 0.25) return
    // 休眠回来一次补很久：火头这段时间走过的地方都要烧到
    const burntCm = Math.min(5, (elapsed * T.smoulderMmPerS) / 10)
    const steps = Math.max(1, Math.ceil(burntCm / T.scorch.stepCm))
    for (let i = steps - 1; i >= 0; i--) {
      const at = ember.clone().addScaledVector(LYING, (burntCm * i) / steps)
      this.scorch.heat(at, elapsed / steps)
    }
  }

  /** 记下快速移动时的折返，返回时间窗内折返了几次。 */
  private countReversals(minSpeed: number, windowS: number): number {
    if (this.velocity.length() > minSpeed) {
      // 隔了很久的两次快速移动不算一来一回
      const recent = this.time - this.lastFastAt < windowS
      if (recent && this.lastFastMove.dot(this.velocity) < 0) this.reversals.push(this.time)
      this.lastFastMove.copy(this.velocity)
      this.lastFastAt = this.time
    }
    this.reversals = this.reversals.filter((t) => this.time - t < windowS)
    return this.reversals.length
  }

  /** 拎着烟灰缸来回甩：倒干净。 */
  private shakeTray(): void {
    const { shakeSpeed, shakeWindowS, shakeReversals } = T.tray
    if (this.countReversals(shakeSpeed, shakeWindowS) < shakeReversals) return
    this.reversals.length = 0
    if (this.butts.length > 0 || this.cigarette?.planted || this.ash.inTrayAny) this.dumpTray()
  }

  /** 拿着打火机一甩：转一圈，盖子合上；再甩一下，转回来打着。 */
  private flickLighter(): void {
    // 凑着烟头时不玩花式；还在转的时候，手的余摆不算下一次
    if (this.snapped || this.lighter.busy) {
      this.reversals.length = 0
      this.lastFastMove.set(0, 0)
      return
    }
    if (this.countReversals(T.lighterFlickSpeed, T.lighterFlickWindowS) === 0) return
    this.reversals.length = 0
    this.lastFastMove.set(0, 0)
    this.lidShut = !this.lidShut
    this.lighter.spin(this.velocity.x > 0 ? -1 : 1)
    if (this.lidShut) this.sound.lighterClose()
    else this.sound.lighter()
  }

  /** 短时间内快速来回甩：点着的弹烟灰，没点的折断；烟灰缸和打火机各有各的反应。 */
  private detectFlick(): void {
    if (this.press?.mode === 'drag') {
      if (this.press.target === 'ashtray') return this.shakeTray()
      if (this.press.target === 'lighter') return this.flickLighter()
    }
    const c = this.cigarette
    if (!c || !this.draggingCigarette || this.stubbing) {
      this.reversals.length = 0
      this.lastFastMove.set(0, 0)
      return
    }
    const overTray = c.sim.state !== 'fresh' && this.zone !== 'hand'
    this.countReversals(overTray ? T.trayFlickSpeed : T.flickSpeed, T.flickWindowS * (c.sim.state === 'fresh' ? 2 : 1))
    if (c.sim.state === 'fresh') {
      if (this.reversals.length >= T.snapReversals) this.snapCigarette()
      return
    }
    if (this.reversals.length >= (overTray ? T.trayFlickReversals : T.flickReversals)) {
      this.reversals.length = 0
      if (c.sim.ashMm > (overTray ? 0.9 : 1.2)) this.dropAsh()
    }
  }

  /** 拿着点燃的烟在缸里停住就慢慢往下插，手一动又抬起来；插进去后转圈（或来回碾）熄灭。 */
  private updateStub(dt: number): void {
    const c = this.cigarette
    if (!c || !this.draggingCigarette || !c.sim.lit || this.zone !== 'bowl') {
      this.dwell = 0
      this.stub = 0
      this.stubAngle = 0
      this.stubMove.set(0, 0)
      return
    }
    const speed = this.velocity.length()
    if (!this.stubbing) {
      this.dwell = speed > T.stubStillSpeed ? Math.max(0, this.dwell - dt * 3) : this.dwell + dt
      if (this.stubbing) {
        this.stubAt.copy(this.offsetInBowl(2.8))
        this.dropAsh()
      }
      return
    }
    const travel = speed * dt
    if (speed > 4) {
      // 手的移动方向转了多少，就算拧了多少
      const turned =
        this.stubMove.lengthSq() > 0
          ? Math.atan2(this.stubMove.cross(this.velocity), this.stubMove.dot(this.velocity))
          : 0
      this.stubMove.copy(this.velocity)
      this.stubAngle += turned
      this.stub += Math.abs(turned) / (T.stubTurns * Math.PI * 2)
    }
    // 转得快时一帧就可能超过 1；不封顶的话热度会变负，灯光算出 NaN，整个画面变黑
    this.stub = Math.min(1, this.stub + dt / T.stubHoldS)
    c.sim.heat = Math.min(c.sim.heat, 0.34 * (1 - this.stub) + 0.05)
    if (Math.random() < dt * 2 + travel * 0.6) {
      this.sound.crush(Math.min(1, this.stub))
      const at = c.view.tip(new THREE.Vector3())
      this.sparks.spawn(at, 2, 0.06, 34, 26)
      this.ash.spawn(at, 1, 0.1, 12, 10)
    }
    if (this.stub >= 1) this.stubOut()
  }

  private updateGlow(): void {
    const c = this.cigarette
    this.glow.intensity = c && c.sim.state !== 'dead' ? Math.max(0, c.sim.heat) ** 1.5 * 9 : 0
    if (!c) return
    const axis = UP.clone().applyQuaternion(c.view.root.quaternion)
    c.view.ember(this.glow.position).addScaledVector(axis, 0.5)
  }

  private emitSmoke(dt: number): void {
    const S = T.smoke
    const unit = this.scale / this.height
    const c = this.cigarette
    if (c && c.sim.state !== 'dead' && c.sim.heat > 0.1) {
      const uv = this.toUv(this.cigarettePx(c.view.ember(new THREE.Vector3())))
      // 吸气时烟被抽进去，烟头冒的反而少；碾的时候冒得多
      const strength =
        (c.sim.lit ? 1 : c.sim.ignition) *
        (1 - 0.65 * c.sim.draw) *
        (this.stubbing ? 2 : 1) *
        (0.8 + 0.2 * Math.sin(this.time * 2.3) * Math.sin(this.time * 0.9))
      const radius = S.wispRadius * unit * c.view.root.scale.x
      this.smoke.addDensity(this.previousEmber ?? uv, uv, S.wispRate * strength * dt, radius, false)
      this.smoke.addVelocity(uv, uv, 0, S.wispSpeed * unit * Math.min(1, dt * 9), radius * 3)
      this.previousEmber = uv
      this.wake(10)
    } else {
      this.previousEmber = null
    }

    if (this.stubWisp) {
      // 掐灭后的余烟：越来越细，最后断断续续
      const { offset } = this.stubWisp
      this.stubWisp.left -= dt
      const left = Math.max(0, this.stubWisp.left / T.stubWispS)
      const pulse = THREE.MathUtils.clamp(left * 2.5 + 0.5 * Math.sin(this.time * 5) + 0.3 * Math.sin(this.time * 11), 0, 1)
      const uv = this.toUv(this.toPx(offset.clone().add(this.ashtray.center).setY(Ashtray.floorY + 0.5)))
      const radius = S.wispRadius * unit * (0.6 + 0.6 * left)
      this.smoke.addDensity(uv, uv, S.wispRate * 0.9 * left ** 0.7 * pulse * dt, radius, false)
      this.smoke.addVelocity(uv, uv, 0, S.wispSpeed * unit * Math.min(1, dt * 7), radius * 3)
      if (this.stubWisp.left <= 0) this.stubWisp = null
      this.wake(10)
    }

    const power = this.lungs.exhaling
    if (power > 0.02) {
      // 气流又散又飘，不能是一根直柱子：直柱子会顶出一个对称的蘑菇头
      const drift = Math.sin(this.time * 1.7) * 0.3 + Math.sin(this.time * 4.3 + 1) * 0.16
      const sway = drift + (Math.random() - 0.5) * 0.9
      const aim = new THREE.Vector2(-0.25, 1).normalize().rotateAround(new THREE.Vector2(), sway)
      const from = this.toUv(this.mouth)
      from.x += ((Math.random() - 0.5) * 2.4 * unit) / (this.width / this.height)
      const reach = 1.5 * unit
      const to = new THREE.Vector2(from.x + (aim.x * reach) / (this.width / this.height), from.y + aim.y * reach)
      // 小口轻飘飘的，大口又浓又远
      const by = ([small, full]: readonly [number, number]): number => THREE.MathUtils.lerp(small, full, this.lungs.depth)
      const radius = S.exhaleRadius * by(S.exhaleRadiusBy) * unit
      const push = S.exhaleSpeed * by(S.exhaleSpeedBy) * unit * power * Math.min(1, dt * 10)
      this.smoke.addDensity(from, to, S.exhaleRate * by(S.exhaleRateBy) * power * dt, radius, true)
      this.smoke.addVelocity(from, to, aim.x * push, aim.y * push, radius * 1.3)
      this.wake(14)
    }
  }

  private draw(dt: number): void {
    this.shake *= Math.exp(-dt * 9)
    // 掐灭那一下只震烟灰缸
    const home = this.ashtray.root.position.clone()
    this.ashtray.root.position.x += Math.sin(this.time * 71) * this.shake * 0.16
    this.ashtray.root.position.z += Math.sin(this.time * 93) * this.shake * 0.16
    this.renderer.clear()
    this.renderer.render(this.scene, this.camera)
    if (this.nearLips) {
      this.renderer.clearDepth()
      // 影子贴图沿用上一遍的，不为这一层重画
      this.renderer.shadowMap.autoUpdate = false
      this.renderer.render(this.scene, this.lipsCamera)
      this.renderer.shadowMap.autoUpdate = true
    }
    this.smoke.render()
    this.rings.render(this.renderer)
    this.ashtray.root.position.copy(home)
  }

  /** 圆环：拿着烟时标出嘴在哪里。 */
  private updateRing(): void {
    const guiding = this.draggingCigarette && this.zone === 'hand' && this.cigarette?.sim.state !== 'dead'
    this.mouthRing.style.opacity = guiding ? '0.6' : '0'
  }
}
