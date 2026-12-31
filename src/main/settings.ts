import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { TRAY_STYLES, type TrayStyle } from '../shared/bridge'
import { EVERY_DAYS, localDay, PER_DAY, type Quota } from '../shared/quota'

export interface Settings {
  adultSmoker: boolean
  sound: boolean
  scale: number
  tray: TrayStyle
  quota: Quota
  displayId: number | null
}

const defaults: Settings = {
  adultSmoker: false,
  sound: true,
  scale: 14,
  tray: 'ceramic',
  // since 为 0 表示还没开始算
  quota: { perDay: 10, everyDays: 3, since: 0 },
  displayId: null
}
const file = (): string => join(app.getPath('userData'), 'settings.json')

export function loadSettings(): Settings {
  const settings = readSettings()
  const { perDay, everyDays, since } = settings.quota ?? defaults.quota
  settings.quota = {
    perDay: PER_DAY.some((n) => n === perDay) ? perDay : defaults.quota.perDay,
    everyDays: EVERY_DAYS.some(({ value }) => value === everyDays) ? everyDays : defaults.quota.everyDays,
    since: Number.isInteger(since) && since > 0 ? since : localDay()
  }
  // 起算日要马上记住，否则每次启动都从头算，永远不会减少
  if (settings.quota.since !== since) saveSettings(settings)
  return settings
}

function readSettings(): Settings {
  try {
    const settings = { ...defaults, ...(JSON.parse(readFileSync(file(), 'utf8')) as Partial<Settings>) }
    if (!TRAY_STYLES.some(({ id }) => id === settings.tray)) settings.tray = defaults.tray
    return settings
  } catch {
    return { ...defaults }
  }
}

export function saveSettings(settings: Settings): void {
  try {
    writeFileSync(file(), JSON.stringify(settings, null, 2))
  } catch (error) {
    console.error('设置保存失败', error)
  }
}
