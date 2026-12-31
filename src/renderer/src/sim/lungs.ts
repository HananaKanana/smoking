import { T } from '../tuning'

/** 吸 → 屏 → 呼。同一个按键：肺里空就是吸，有烟就是呼。 */
export class Lungs {
  /** 肺里的烟 0..1 */
  smoke = 0
  /** 当前呼气力度 0..1 */
  exhaling = 0
  /** 这一口吸得多深 0..1，决定吐得多重 */
  depth = 0
  private heldS = 0
  private inhaling = false
  private releasing = false

  /** 按键落下时调用。返回这次按下是吸还是呼。 */
  get wantsExhale(): boolean {
    return this.smoke > 0.03 && !this.inhaling
  }

  /** 吐一个烟圈。烟不够时返回 false。吐了就重新计屏息时间。 */
  blowRing(): boolean {
    if (!this.wantsExhale) return false
    this.smoke = Math.max(0, this.smoke - T.ring.smoke)
    this.depth = this.smoke
    this.heldS = 0
    this.releasing = false
    return true
  }

  /** 一口吸完了，憋一小会儿就自己呼出来。 */
  releaseSoon(): void {
    this.heldS = Math.max(this.heldS, T.holdMaxS - T.mouth.pauseS)
  }

  /**
   * @param draw 这一帧实际从烟里吸到的力度 0..1
   * @param inhaleHeld 正按着吸
   * @param exhaleHeld 正按着呼
   * @param blow 麦克风吹气强度 0..1
   */
  update(dt: number, draw: number, inhaleHeld: boolean, exhaleHeld: boolean, blow: number): void {
    this.inhaling = inhaleHeld
    if (inhaleHeld) {
      this.smoke = Math.min(1, this.smoke + (draw * dt) / T.inhaleFullS)
      this.depth = this.smoke
      this.heldS = 0
      this.releasing = false
      this.exhaling = 0
      return
    }

    if (this.smoke <= 0) {
      this.exhaling = 0
      this.releasing = false
      this.heldS = 0
      return
    }

    this.heldS += dt
    if (this.heldS > T.holdMaxS) this.releasing = true

    const target = Math.max(exhaleHeld ? 0.85 : 0, blow, this.releasing ? 0.6 : 0)
    this.exhaling += (target - this.exhaling) * Math.min(1, dt * 7)
    if (this.exhaling < 0.01) this.exhaling = 0
    this.smoke -= (this.exhaling * dt) / T.exhaleFullS
    if (this.smoke <= 0.005) this.smoke = 0
  }
}
