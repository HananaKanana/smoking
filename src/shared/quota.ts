/** 每天烟盒里放几支，隔几天少一支。 */
export interface Quota {
  /** 起步支数 */
  perDay: number
  /** 隔几天少一支；0 = 不减少 */
  everyDays: number
  /** 从哪天算起（localDay） */
  since: number
}

export const PER_DAY = [20, 15, 10, 5] as const
export const EVERY_DAYS = [
  { value: 3, label: '每 3 天少一支' },
  { value: 7, label: '每周少一支' },
  { value: 0, label: '不减少' }
] as const

/** 本地日期的序号，过了零点加一。 */
export function localDay(now = new Date()): number {
  return Math.floor((now.getTime() - now.getTimezoneOffset() * 60000) / 86400000)
}

/** 某天的定量，最少一支。 */
export function allowance({ perDay, everyDays, since }: Quota, day: number): number {
  const fewer = everyDays > 0 ? Math.floor(Math.max(0, day - since) / everyDays) : 0
  return Math.max(1, perDay - fewer)
}
