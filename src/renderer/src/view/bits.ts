import * as THREE from 'three'
import { T } from '../tuning'
import { Ashtray } from './props'

interface Bit {
  position: THREE.Vector3
  velocity: THREE.Vector3
  rotation: THREE.Euler
  size: number
  /** 颜色，存盘用 */
  color: number
  life: number
  moving: boolean
  /** 落在烟灰缸里，跟着缸走 */
  inTray: boolean
  /** 正从桌面跳进缸里：起点、落点（相对缸中心）、进度 0–1 */
  hop: { from: THREE.Vector3; to: THREE.Vector3; t: number } | null
  /** 从缸里倒出去了，顺着这个方向往屏幕下面掉 */
  falling: THREE.Vector3 | null
}

/** 会往下掉的小颗粒：烟灰（留在原处）和火星（转瞬即逝）。满了就回收最早的。 */
export class Bits {
  readonly mesh: THREE.InstancedMesh
  private bits: Bit[] = []
  private next = 0
  /** 上次存盘之后有没有变过 */
  private dirty = false
  private matrix = new THREE.Matrix4()
  private quaternion = new THREE.Quaternion()
  private scale = new THREE.Vector3()

  constructor(private kind: 'ash' | 'spark', private ashtray: Ashtray, private capacity: number) {
    const material =
      kind === 'ash'
        ? new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 })
        : new THREE.MeshBasicMaterial({ color: 0xffa040, toneMapped: false })
    this.mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), material, capacity)
    // 先建好颜色缓冲，否则第一次掉灰时要重新编译材质
    if (kind === 'ash') this.mesh.setColorAt(0, new THREE.Color())
    this.mesh.count = 0
    this.mesh.frustumCulled = false
    this.mesh.receiveShadow = kind === 'ash'
  }

  spawn(at: THREE.Vector3, count: number, size: number, spread: number, lift: number, tint?: THREE.Color): void {
    for (let i = 0; i < count; i++) {
      const random = (): number => Math.random() - 0.5
      const index = this.next
      const g = 0.2 + Math.random() * 0.4
      const color = tint ? tint.clone().multiplyScalar(0.6 + g) : new THREE.Color(g, g * 0.985, g * 0.96)
      this.next = (this.next + 1) % this.capacity
      this.bits[index] = {
        position: at.clone().add(new THREE.Vector3(random(), random(), random()).multiplyScalar(0.5)),
        velocity: new THREE.Vector3(random() * spread, lift * Math.random(), random() * spread),
        rotation: new THREE.Euler(random() * 6, random() * 6, random() * 6),
        size: size * (0.35 + Math.random() * 0.75),
        color: color.getHex(),
        life: this.kind === 'ash' ? Infinity : 0.25 + Math.random() * 0.45,
        moving: true,
        inTray: false,
        hop: null,
        falling: null
      }
      if (this.kind === 'ash') {
        this.mesh.setColorAt(index, color)
        if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
      }
      this.write(index)
    }
    this.mesh.count = this.bits.length
  }

  /** 落定的灰，存盘用。没变过就返回 null。缸里的灰相对缸中心记，跟着缸走。 */
  save(): number[][] | null {
    if (!this.dirty) return null
    this.dirty = false
    const round = (n: number): number => Math.round(n * 100) / 100
    return this.bits
      .filter((bit) => bit.size > 0 && !bit.moving && bit.life === Infinity)
      .map(({ position, size, color, inTray }) => {
        const p = inTray ? position.clone().sub(this.ashtray.center) : position
        return [round(p.x), round(p.y), round(p.z), round(size), color, inTray ? 1 : 0]
      })
  }

  load(saved: unknown): void {
    if (!Array.isArray(saved)) return
    for (const values of saved.slice(-this.capacity) as number[][]) {
      if (!Array.isArray(values) || values.length !== 6 || !values.every(Number.isFinite)) continue
      const [x, y, z, size, color, inTray] = values
      const index = this.next
      this.next = (this.next + 1) % this.capacity
      const position = new THREE.Vector3(x, y, z)
      if (inTray) position.add(this.ashtray.center)
      this.bits[index] = {
        position,
        velocity: new THREE.Vector3(),
        rotation: new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6),
        size,
        color,
        life: Infinity,
        moving: false,
        inTray: inTray === 1,
        hop: null,
        falling: null
      }
      this.mesh.setColorAt(index, new THREE.Color(color))
      this.write(index)
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
    this.mesh.count = this.bits.length
    this.dirty = false
  }

  update(dt: number): void {
    this.bits.forEach((bit, i) => {
      if (bit.falling) {
        bit.life -= dt
        bit.velocity.addScaledVector(bit.falling, 220 * dt)
        bit.position.addScaledVector(bit.velocity, dt)
        if (bit.life <= 0) Object.assign(bit, { size: 0, moving: false, falling: null })
        this.write(i)
        return
      }
      if (bit.hop) {
        this.advanceHop(bit, bit.hop, dt)
        this.write(i)
        return
      }
      if (!bit.moving) {
        // 落定的灰一直留着，等人来扫；只有被吹散的会消失
        if (bit.size === 0 || bit.life === Infinity) return
        bit.life -= dt
        if (bit.life <= 0) bit.size = 0
        else if (bit.life < 1) bit.size *= Math.exp(-3 * dt)
        this.write(i)
        return
      }
      bit.life -= dt
      bit.velocity.y -= (this.kind === 'ash' ? 420 : 160) * dt
      bit.velocity.multiplyScalar(Math.exp(-1.6 * dt))
      bit.position.addScaledVector(bit.velocity, dt)
      const floor = this.floorAt(bit.position) + bit.size * 0.45
      if (bit.position.y <= floor) {
        bit.position.y = floor
        if (this.kind === 'ash') {
          bit.moving = false
          bit.inTray = floor >= Ashtray.floorY
        }
        else bit.velocity.y *= -0.3
      }
      if (bit.life <= 0) {
        bit.size = 0
        bit.moving = false
      }
      this.write(i)
    })
  }

  /** 还有没有在动或等着消失的颗粒。 */
  get busy(): boolean {
    return this.bits.some((bit) => bit.size > 0 && (bit.moving || bit.life !== Infinity))
  }

  private onTable(bit: Bit): boolean {
    return bit.size > 0 && !bit.moving && !bit.inTray && bit.life === Infinity
  }

  /** 桌面上这一点附近有没有灰。 */
  near(at: THREE.Vector3, radius: number): boolean {
    return this.bits.some(
      (bit) => this.onTable(bit) && Math.hypot(bit.position.x - at.x, bit.position.z - at.z) < radius
    )
  }

  /** 手从 from 扫到 to，带着碰到的灰走；碰到烟灰缸就跳进去，outside 的直接没了。 */
  sweep(
    from: THREE.Vector3,
    to: THREE.Vector3,
    outside: (p: THREE.Vector3) => boolean
  ): { pushed: number; caught: number } {
    const path = new THREE.Line3(from.clone().setY(0), to.clone().setY(0))
    const move = path.delta(new THREE.Vector3())
    const flat = new THREE.Vector3()
    const nearest = new THREE.Vector3()
    const result = { pushed: 0, caught: 0 }
    this.bits.forEach((bit, i) => {
      if (!this.onTable(bit)) return
      flat.copy(bit.position).setY(0)
      const t = path.closestPointToPointParameter(flat, true)
      if (path.at(t, nearest).distanceTo(flat) > T.sweep.radiusCm) return
      result.pushed++
      // 每粒跟手的程度略有不同，扫过会拖出一点尾巴
      const push = move.clone().multiplyScalar((1 - t) * (0.9 + (i % 10) * 0.01))
      const center = this.ashtray.center.clone().setY(0)
      const end = flat.clone().add(push)
      const reach = new THREE.Line3(flat.clone(), end).closestPointToPoint(center, true, nearest).distanceTo(center)
      if (reach < Ashtray.bodyRadius + 0.25) {
        const angle = Math.random() * Math.PI * 2
        const inward = nearest.clone().sub(center).clampLength(0, 1.8)
        const spread = Math.random() * 1.6
        bit.hop = {
          // 从缸外贴着缸壁的地方起跳，不能从缸壁里冒出来
          from: flat.clone().sub(center).setLength(Ashtray.bodyRadius + 0.25).add(center).setY(bit.position.y),
          to: inward.add(new THREE.Vector3(Math.cos(angle) * spread, 0, Math.sin(angle) * spread)),
          t: -Math.random() * 0.25
        }
        bit.moving = true
        result.caught++
        return
      }
      bit.position.x = end.x
      bit.position.z = end.z
      bit.rotation.x += push.length() * 1.5
      if (outside(bit.position)) {
        bit.size = 0
        bit.life = 0
      }
      this.write(i)
    })
    return result
  }

  /** 对着桌面这一点吹一口：附近的灰飞散、消失。 */
  blow(at: THREE.Vector3): void {
    for (const bit of this.bits) {
      if (!this.onTable(bit)) continue
      const away = bit.position.clone().sub(at).setY(0)
      const distance = away.length()
      if (distance > T.sweep.blowCm) continue
      if (distance < 0.05) away.set(Math.random() - 0.5, 0, Math.random() - 0.5)
      this.launch(bit, away.normalize(), (1 - distance / T.sweep.blowCm) * 0.6 + 0.4)
    }
  }

  /** 从 mouth 那边持续吹过来的风，一粒一粒把桌面上的灰带走。返回这一下飞起来的某一粒的位置。 */
  gust(mouth: THREE.Vector3, strength: number, dt: number): THREE.Vector3 | null {
    let lifted: THREE.Vector3 | null = null
    for (const bit of this.bits) {
      if (!this.onTable(bit) || Math.random() > strength * T.sweep.micRate * dt) continue
      lifted = bit.position.clone()
      this.launch(bit, bit.position.clone().sub(mouth).setY(0).normalize(), 0.7 + strength * 0.9)
    }
    return lifted
  }

  get inTrayAny(): boolean {
    return this.bits.some((bit) => bit.size > 0 && bit.inTray)
  }

  get onTableAny(): boolean {
    return this.bits.some((bit) => this.onTable(bit))
  }

  private launch(bit: Bit, direction: THREE.Vector3, power: number): void {
    bit.velocity.copy(direction).multiplyScalar((30 + Math.random() * 40) * power)
    bit.velocity.x += (Math.random() - 0.5) * 14
    bit.velocity.y = (25 + Math.random() * 45) * power
    bit.life = 0.5 + Math.random() * 0.7
    bit.moving = true
  }

  /** 缸里的灰往屏幕下面倒光；everything 时桌面上的也一起。lift 把它们挪到别的东西前面。 */
  dump(down: THREE.Vector3, lift: THREE.Vector3, everything: boolean): void {
    for (const bit of this.bits) {
      if (bit.size === 0 || bit.falling || !(everything || bit.inTray || bit.hop)) continue
      const scatter = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)
      bit.position.add(lift)
      bit.velocity.copy(scatter.multiplyScalar(26)).addScaledVector(down, -10 - Math.random() * 25)
      Object.assign(bit, { falling: down, hop: null, inTray: false, moving: true, life: 1.6 })
    }
  }

  /** 先往上再往里，从缸沿上面翻过去。 */
  private advanceHop(bit: Bit, hop: NonNullable<Bit['hop']>, dt: number): void {
    hop.t += dt / 0.32
    const t = THREE.MathUtils.clamp(hop.t, 0, 1)
    const floor = Ashtray.floorY + bit.size * 0.45
    const to = hop.to.clone().add(this.ashtray.center)
    bit.position.lerpVectors(hop.from, to, t * t)
    bit.position.y = THREE.MathUtils.lerp(hop.from.y, floor, t) + 4 * 3.4 * t * (1 - t)
    if (t < 1) return
    bit.hop = null
    bit.moving = false
    bit.inTray = true
  }

  /** 烟灰缸被拖走了，缸里的灰一起走。 */
  carry(delta: THREE.Vector3): void {
    this.bits.forEach((bit, i) => {
      if (!bit.inTray) return
      bit.position.add(delta)
      this.write(i)
    })
  }

  /** 落点高度；落在缸壁上的滑回缸里。 */
  floorAt(p: THREE.Vector3): number {
    const c = this.ashtray.center
    const dx = p.x - c.x
    const dz = p.z - c.z
    const r = Math.hypot(dx, dz)
    // 只看水平位置：缸底很薄，按高度判断的话一帧就穿过去了
    if (r > 6.1) return 0
    if (r > 3.8 && p.y < Ashtray.rimY) {
      p.x = c.x + (dx / r) * 3.8
      p.z = c.z + (dz / r) * 3.8
      return Ashtray.floorY
    }
    return r > 5.2 ? Ashtray.rimY : Ashtray.floorY
  }

  private write(i: number): void {
    const bit = this.bits[i]
    this.dirty = true
    this.scale.set(bit.size, bit.size * 0.6, bit.size)
    this.matrix.compose(bit.position, this.quaternion.setFromEuler(bit.rotation), this.scale)
    this.mesh.setMatrixAt(i, this.matrix)
    this.mesh.instanceMatrix.needsUpdate = true
  }
}
