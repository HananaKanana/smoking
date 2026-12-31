import type { Quota } from './quota'

/** 烟灰缸样式，按菜单里的顺序 */
export const TRAY_STYLES = [
  { id: 'ceramic', label: '墨绿陶瓷' },
  { id: 'celadon', label: '天青釉' },
  { id: 'black', label: '黑釉金边' },
  { id: 'steel', label: '不锈钢' },
  { id: 'porcelain', label: '白瓷蓝边' }
] as const
export type TrayStyle = (typeof TRAY_STYLES)[number]['id']

/** 主进程 → 画面 */
export type Command =
  | { type: 'sound'; on: boolean }
  | { type: 'mic'; on: boolean }
  /** 每厘米多少像素 */
  | { type: 'scale'; value: number }
  | { type: 'tray'; style: TrayStyle }
  | { type: 'quota'; quota: Quota }
  | { type: 'home' }
  | { type: 'empty' }

/** 画面 → 主进程 */
export interface Bridge {
  ready(): void
  /** 光标是否在某个物件上。不在时整个窗口鼠标穿透。 */
  setInteractive(on: boolean): void
  openMenu(): void
  micChanged(active: boolean, error?: string): void
  onCommand(listener: (command: Command) => void): void
}
