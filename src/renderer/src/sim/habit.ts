import { allowance, localDay, type Quota } from '../../../shared/quota'
import { T } from '../tuning'

const STORAGE_KEY = 'habit'

/** 跨天记着的事：今天抽了几支、烟灰缸熏得多黄。只存在本机。 */
export class Habit {
  /** 熏黄的程度 0..1 */
  stain = 0
  private quota: Quota = { perDay: 10, everyDays: 0, since: 0 }
  private day = localDay()
  private taken = 0
  /** 熏黄上次结算到什么时候 */
  private at = Date.now()
  private unsavedMm = 0

  constructor() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Record<string, unknown> | null
      if (!saved) return
      const number = (key: string, fallback: number): number =>
        Number.isFinite(saved[key]) ? (saved[key] as number) : fallback
      this.day = number('day', this.day)
      this.taken = Math.max(0, number('taken', 0))
      this.stain = Math.min(1, Math.max(0, number('stain', 0)))
      this.at = number('at', this.at)
    } catch {
      // 存坏了就从头记
    }
    this.fade()
  }

  setQuota(quota: Quota): void {
    this.quota = quota
  }

  /** 今天的烟盒里还剩几支。 */
  get left(): number {
    this.newDay()
    return Math.max(0, allowance(this.quota, this.day) - this.taken)
  }

  /** 明天的烟盒里会有几支。 */
  get tomorrow(): number {
    this.newDay()
    return allowance(this.quota, this.day + 1)
  }

  take(): void {
    this.newDay()
    this.taken++
    this.save()
  }

  giveBack(): void {
    this.newDay()
    this.taken = Math.max(0, this.taken - 1)
    this.save()
  }

  /** 烧掉了这么长的烟丝。 */
  burn(mm: number): void {
    this.fade()
    this.stain = Math.min(1, this.stain + (mm / T.tobaccoMm) * T.stain.perCigarette)
    this.unsavedMm += mm
    if (this.unsavedMm > 2) this.save()
  }

  /** 不抽的时候慢慢变干净。 */
  fade(): void {
    const now = Date.now()
    this.stain = Math.max(0, this.stain - (Math.max(0, now - this.at) / 86400000) * T.stain.fadePerDay)
    this.at = now
  }

  private newDay(): void {
    const today = localDay()
    if (today === this.day) return
    this.day = today
    this.taken = 0
  }

  private save(): void {
    this.unsavedMm = 0
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ day: this.day, taken: this.taken, stain: this.stain, at: this.at }))
  }
}
