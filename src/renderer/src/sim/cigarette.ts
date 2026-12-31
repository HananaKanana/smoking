import { T } from '../tuning'

/** out = 掐灭了但还能再点；dead = 抽到头了 */
export type CigaretteState = 'fresh' | 'lit' | 'out' | 'dead'

/**
 * 一支烟的燃烧状态，不涉及画面。
 * 自然燃烧对时间是线性的，所以休眠或切后台后一次补上很长的 dt 也准确。
 */
export class Cigarette {
  state: CigaretteState = 'fresh'
  /** 已烧掉的烟丝长度 */
  burntMm = 0
  /** 还挂在烟头上的灰 */
  ashMm = 0
  /** 火头亮度 0..1 */
  heat = 0
  /** 当前吸力 0..1 */
  draw = 0
  /** 点火进度 0..1 */
  ignition = 0

  get remainingMm(): number {
    return Math.max(0, T.tobaccoMm - this.burntMm)
  }

  get lit(): boolean {
    return this.state === 'lit'
  }

  get lightable(): boolean {
    return this.state === 'fresh' || this.state === 'out'
  }

  /** 火苗凑着烟头。返回 true 表示这一刻点着了。 */
  applyFlame(dt: number): boolean {
    if (!this.lightable) return false
    this.ignition = Math.min(1, this.ignition + dt / T.igniteS)
    this.heat = this.ignition * 0.8
    if (this.ignition < 1) return false
    this.state = 'lit'
    return true
  }

  /**
   * 推进 seconds 秒。held：拿在手里或含着，灰再长也不会自己断。
   * 返回自己断掉的烟灰长度，以及是否刚好在这段时间里烧完。
   */
  advance(seconds: number, drawing: boolean, held: boolean): { brokenAshMm: number[]; burntOut: boolean } {
    const result = { brokenAshMm: [] as number[], burntOut: false }

    const target = drawing && this.lit ? 1 : 0
    const step = Math.min(1, seconds / T.drawRampS)
    this.draw += (target - this.draw) * step

    if (!this.lit) {
      // 没点着就移开火苗，烟头慢慢凉下来
      this.heat *= Math.exp(-seconds * 3)
      if (this.lightable) this.ignition = Math.max(0, this.ignition - seconds * 0.4)
      return result
    }

    const heatTarget = 0.34 + 0.66 * this.draw
    this.heat += (heatTarget - this.heat) * Math.min(1, seconds * (this.draw > this.heat ? 6 : 1.8))

    const limit = T.tobaccoMm - T.deadMm - this.burntMm
    const burn = Math.min(limit, (T.smoulderMmPerS + T.drawMmPerS * this.draw) * seconds)
    this.burntMm += burn
    this.ashMm += burn
    while (!held && this.ashMm > T.ashMaxMm) {
      const piece = T.ashMaxMm * 0.8
      this.ashMm -= piece
      result.brokenAshMm.push(piece)
    }
    if (burn >= limit) {
      this.extinguish()
      result.burntOut = true
    }
    return result
  }

  /** 弹掉烟灰，返回掉下来的长度（留一点薄灰）。 */
  dropAsh(): number {
    const dropped = Math.max(0, this.ashMm - 0.6)
    this.ashMm -= dropped
    return dropped
  }

  extinguish(): void {
    this.state = this.remainingMm >= T.relightMinMm ? 'out' : 'dead'
    this.draw = 0
    this.ignition = 0
  }
}
