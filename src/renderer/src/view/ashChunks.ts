import * as THREE from 'three'
import { T } from '../tuning'
import type { Bits } from './bits'
import { createAshPiece } from './cigaretteView'
import { Ashtray } from './props'

interface Chunk {
  root: THREE.Group
  from: THREE.Vector3
  to: THREE.Vector3
  spin: THREE.Vector3
  /** 刚断开时的放大倍数（在嘴边断的比桌面上的大） */
  scale: number
  lengthMm: number
  t: number
  seconds: number
}

/** 弹下来的一整截烟灰：先整个掉下去，落地才碎成渣。 */
export class AshChunks {
  readonly root = new THREE.Group()
  private chunks: Chunk[] = []

  constructor(private ash: Bits) {}

  get busy(): boolean {
    return this.chunks.length > 0
  }

  /** from、to 是这截灰中点的起止位置；落点高度由地方决定。 */
  drop(from: THREE.Vector3, to: THREE.Vector3, turn: THREE.Quaternion, lengthMm: number, scale: number): void {
    const root = createAshPiece(lengthMm / 10)
    root.position.copy(from)
    root.quaternion.copy(turn)
    root.scale.setScalar(scale)
    this.root.add(root)
    const land = to.clone().setY(0)
    land.y = this.ash.floorAt(land) + T.radiusCm * 0.6
    this.chunks.push({
      root,
      from: from.clone(),
      to: land,
      spin: new THREE.Vector3(Math.random() - 0.5, 0, Math.random() - 0.5).multiplyScalar(7),
      scale,
      lengthMm,
      t: 0,
      seconds: Math.max(0.06, Math.sqrt((2 * Math.max(0, from.y - land.y)) / T.ashFallSpeedup))
    })
  }

  /** 返回这一刻灰落在了哪；没有落地的是 null。 */
  update(dt: number): 'tray' | 'table' | null {
    let landed: 'tray' | 'table' | null = null
    this.chunks = this.chunks.filter((chunk) => {
      const { root, from, to, spin } = chunk
      chunk.t = Math.min(1, chunk.t + dt / chunk.seconds)
      root.position.lerpVectors(from, to, chunk.t)
      root.position.y = THREE.MathUtils.lerp(from.y, to.y, chunk.t ** 2)
      root.rotation.x += spin.x * dt
      root.rotation.z += spin.z * dt
      root.scale.setScalar(THREE.MathUtils.lerp(chunk.scale, 1, chunk.t))
      if (chunk.t < 1) return true
      this.shatter(chunk)
      landed = to.y > Ashtray.floorY ? 'tray' : 'table'
      root.removeFromParent()
      for (const mesh of root.children as THREE.Mesh[]) {
        mesh.geometry.dispose()
        ;(mesh.material as THREE.Material).dispose()
      }
      return false
    })
    return landed
  }

  /** 沿着这截灰的长度碎开：几块大的，一片细的。 */
  private shatter({ root, to, lengthMm }: Chunk): void {
    const along = new THREE.Vector3(0, 1, 0).applyQuaternion(root.quaternion).setY(0)
    const parts = Math.max(2, Math.round(lengthMm / 4))
    for (let i = 0; i < parts; i++) {
      const at = to.clone().addScaledVector(along, ((i + 0.5) / parts - 0.5) * (lengthMm / 10) * 0.8)
      this.ash.spawn(at, 1, 0.3, 5, 8)
      this.ash.spawn(at, 5, 0.13, 16, 22)
    }
  }
}
