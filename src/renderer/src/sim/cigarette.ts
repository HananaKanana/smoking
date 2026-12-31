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
  /** 被火燎黑过，熄了也不会变回新的 */
  singed = false
  /** 这一次拿开火苗后，火星燃开还是熄灭的分界 */
  private tip: number = T.igniteTip

  /** 上次退出时留下的那支。当时点着的，现在已经灭了。 */
  static restore(saved: Record<string, unknown>): Cigarette | null {
    const { state, burntMm, ashMm, singed } = saved
    if (typeof burntMm !== 'number' || !(burntMm >= 0 && burntMm <= T.tobaccoMm)) return null
    const cigarette = new Cigarette()
    cigarette.burntMm = burntMm
    cigarette.ashMm = typeof ashMm === 'number' && ashMm >= 0 ? Math.min(ashMm, T.ashMaxMm) : 0
    cigarette.singed = singed === true
    if (state !== 'fresh') cigarette.extinguish()
    return cigarette
  }

  get remainingMm(): number {
    return Math.max(0, T.tobaccoMm - this.burntMm)
  }

  get lit(): boolean {
    return this.state === 'lit'
  }

  /** 完全没碰过火，还能塞回烟盒 */
  get pristine(): boolean {
    return this.state === 'fresh' && !this.singed
  }

  get lightable(): boolean {
    return this.state === 'fresh' || this.state === 'out'
  }

  /** 火苗凑着烟头，越烧越亮。返回 true 表示这一刻点着了。 */
  applyFlame(dt: number, atLips: boolean): boolean {
    if (!this.lightable) return false
    this.ignition = Math.min(1, this.ignition + (dt * (atLips ? T.igniteLipsBoost : 1)) / T.igniteS)
    if (this.ignition > 0.15) this.singed = true
    this.tip = T.igniteTip + (Math.random() * 2 - 1) * T.igniteTipJitter
    this.glow(dt, 10)
    if (this.ignition < 1) return false
    this.state = 'lit'
    return true
  }

  /** 没完全点着时，火星的亮度跟着点火进度走。 */
  private glow(seconds: number, rate: number): void {
    const target = 0.85 * this.ignition ** 1.4
    this.heat += (target - this.heat) * (1 - Math.exp(-seconds * rate))
  }

  /**
   * 推进 seconds 秒。held：拿在手里或含着，灰能撑得更长才断。
   * 返回自己断掉的烟灰长度，以及是否刚好在这段时间里烧完、或火星自己燃开点着了。
   */
  advance(seconds: number, drawing: boolean, held: boolean): { brokenAshMm: number[]; burntOut: boolean; caught: boolean } {
    const result = { brokenAshMm: [] as number[], burntOut: false, caught: false }

    const target = drawing && this.lit ? 1 : 0
    const step = Math.min(1, seconds / T.drawRampS)
    this.draw += (target - this.draw) * step

    if (!this.lit) {
      // 提前拿开火苗：烧得够久，火星自己慢慢燃开；不够就暗下去，熄灭
      if (this.ignition > 0) {
        const away = this.ignition - this.tip
        const speed = away * 0.8 + (away > 0 ? 0.12 : -0.12)
        this.ignition = Math.min(1, Math.max(0, this.ignition + speed * seconds))
      }
      this.glow(seconds, 3)
      if (this.ignition === 1) {
        this.state = 'lit'
        result.caught = true
      }
      return result
    }

    const heatTarget = 0.34 + 0.66 * this.draw
    this.heat += (heatTarget - this.heat) * Math.min(1, seconds * (this.draw > this.heat ? 6 : 1.8))

    const limit = T.tobaccoMm - T.deadMm - this.burntMm
    const burn = Math.min(limit, (T.smoulderMmPerS + T.drawMmPerS * this.draw) * seconds)
    this.burntMm += burn
    this.ashMm += burn
    const max = held ? T.ashHeldMaxMm : T.ashMaxMm
    while (this.ashMm > max) {
      const piece = max * 0.8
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
