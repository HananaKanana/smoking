import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Menu, screen, session, systemPreferences, Tray, type Display } from 'electron'
import { TRAY_STYLES, type Command } from '../shared/bridge'
import { EVERY_DAYS, localDay, PER_DAY, type Quota } from '../shared/quota'
import { loadSettings, saveSettings, type Settings } from './settings'
import { createTrayIcon } from './trayIcon'

const SIZES = [
  { label: '小', value: 10 },
  { label: '中', value: 14 },
  { label: '大', value: 19 }
]

let settings: Settings
let win: BrowserWindow | null = null
let tray: Tray | null = null
let micOn = false

function currentDisplay(): Display {
  return screen.getAllDisplays().find((d) => d.id === settings.displayId) ?? screen.getPrimaryDisplay()
}

function send(command: Command): void {
  win?.webContents.send('command', command)
}

function update(change: Partial<Settings>): void {
  settings = { ...settings, ...change }
  saveSettings(settings)
  refreshMenu()
}

function updateQuota(change: Partial<Quota>): void {
  update({ quota: { ...settings.quota, ...change } })
  send({ type: 'quota', quota: settings.quota })
}

/** 铺满一块屏幕的透明浮层。没碰到物件时鼠标全部穿透给下面的软件。 */
function createOverlay(): void {
  win = new BrowserWindow({
    ...currentDisplay().workArea,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    // 点物件时不抢走正在用的软件的焦点
    focusable: false,
    acceptFirstMouse: true,
    show: false,
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  win.setAlwaysOnTop(true, 'floating')
  if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(true, { skipTransformProcessType: true })
  win.setIgnoreMouseEvents(true, { forward: true })

  win.once('ready-to-show', () => win?.showInactive())
  win.on('show', refreshMenu)
  win.on('hide', refreshMenu)
  win.on('closed', () => (win = null))

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => {
    if (event.url !== win?.webContents.getURL()) event.preventDefault()
  })
  // 浮层没有界面可看报错，转到终端
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error') console.error(event.message)
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

function fitDisplay(): void {
  win?.setBounds(currentDisplay().workArea)
  refreshMenu()
}

/** 以系统里登记的为准，不另外存：用户也可能在系统设置里改。 */
function toggleLogin(): void {
  const on = !app.getLoginItemSettings().openAtLogin
  app.setLoginItemSettings({ openAtLogin: on })
  refreshMenu()
  if (app.getLoginItemSettings().openAtLogin === on) return
  const where = process.platform === 'darwin' ? '系统设置 → 通用 → 登录项' : '任务管理器 → 启动应用'
  void dialog.showMessageBox({ type: 'warning', message: `没有改成，请到「${where}」里设置。`, buttons: ['好'] })
}

function buildMenu(): Menu {
  const displays = screen.getAllDisplays()
  return Menu.buildFromTemplate([
    {
      label: win?.isVisible() ? '收起' : '显示',
      click: () => (win?.isVisible() ? win.hide() : win?.showInactive())
    },
    { type: 'separator' },
    { label: '清空烟灰缸', click: () => send({ type: 'empty' }) },
    { label: '全部归位', click: () => send({ type: 'home' }) },
    {
      label: '烟灰缸样式',
      submenu: TRAY_STYLES.map(({ id, label }) => ({
        label,
        type: 'radio' as const,
        checked: settings.tray === id,
        click: () => {
          update({ tray: id })
          send({ type: 'tray', style: id })
        }
      }))
    },
    {
      label: '每天的烟',
      submenu: [
        ...PER_DAY.map((perDay) => ({
          label: `${perDay} 支起`,
          type: 'radio' as const,
          checked: settings.quota.perDay === perDay,
          click: () => updateQuota({ perDay, since: localDay() })
        })),
        { type: 'separator' as const },
        ...EVERY_DAYS.map(({ value, label }) => ({
          label,
          type: 'radio' as const,
          checked: settings.quota.everyDays === value,
          click: () => updateQuota({ everyDays: value })
        }))
      ]
    },
    {
      label: '大小',
      submenu: SIZES.map(({ label, value }) => ({
        label,
        type: 'radio' as const,
        checked: settings.scale === value,
        click: () => {
          update({ scale: value })
          send({ type: 'scale', value })
        }
      }))
    },
    {
      label: '屏幕',
      visible: displays.length > 1,
      submenu: displays.map((d, i) => ({
        label: d.label || `屏幕 ${i + 1}`,
        type: 'radio' as const,
        checked: d.id === currentDisplay().id,
        click: () => {
          update({ displayId: d.id })
          fitDisplay()
        }
      }))
    },
    { type: 'separator' },
    {
      label: '对麦克风吹气',
      type: 'checkbox',
      checked: micOn,
      click: () => send({ type: 'mic', on: !micOn })
    },
    {
      label: '声音',
      type: 'checkbox',
      checked: settings.sound,
      click: () => {
        update({ sound: !settings.sound })
        send({ type: 'sound', on: settings.sound })
      }
    },
    { type: 'separator' },
    {
      label: '开机自动启动',
      type: 'checkbox',
      // 开发时登记的会是 Electron 自己
      visible: app.isPackaged,
      checked: app.isPackaged && app.getLoginItemSettings().openAtLogin,
      click: toggleLogin
    },
    { label: '退出', click: () => app.quit() }
  ])
}

function refreshMenu(): void {
  tray?.setContextMenu(buildMenu())
}

function setupMessages(): void {
  ipcMain.on('ready', () => {
    send({ type: 'sound', on: settings.sound })
    send({ type: 'scale', value: settings.scale })
    send({ type: 'tray', style: settings.tray })
    send({ type: 'quota', quota: settings.quota })
  })
  ipcMain.on('interactive', (_event, on: boolean) => {
    if (on) win?.setIgnoreMouseEvents(false)
    else win?.setIgnoreMouseEvents(true, { forward: true })
  })
  ipcMain.on('menu', () => {
    if (win) buildMenu().popup({ window: win })
  })
  ipcMain.on('mic', (_event, active: boolean, error?: string) => {
    micOn = active
    refreshMenu()
    if (error) void dialog.showMessageBox({ type: 'warning', message: error, buttons: ['好'] })
  })
}

/** 只放行麦克风（吹气检测），其余权限一律拒绝。 */
function setupPermissions(): void {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) => {
    const types = 'mediaTypes' in details ? (details.mediaTypes ?? []) : []
    const audioOnly = permission === 'media' && types.includes('audio') && !types.includes('video')
    if (!audioOnly) return callback(false)
    if (process.platform !== 'darwin') return callback(true)
    systemPreferences.askForMediaAccess('microphone').then(callback, () => callback(false))
  })
}

async function confirmAdultSmoker(): Promise<boolean> {
  if (settings.adultSmoker) return true
  const { response } = await dialog.showMessageBox({
    type: 'question',
    message: '你已成年，并且正在吸烟吗？',
    detail: '这是给想戒烟的人用的。',
    buttons: ['是', '不是，退出'],
    defaultId: 0,
    cancelId: 1
  })
  if (response !== 0) return false
  settings.adultSmoker = true
  saveSettings(settings)
  return true
}

async function start(): Promise<void> {
  await app.whenReady()
  settings = loadSettings()
  if (!(await confirmAdultSmoker())) return app.quit()

  // 只留菜单栏图标，不占程序坞
  if (process.platform === 'darwin') app.setActivationPolicy('accessory')
  setupPermissions()
  setupMessages()
  createOverlay()

  tray = new Tray(createTrayIcon())
  tray.setToolTip('最后一支')
  if (process.platform !== 'darwin') tray.on('click', () => win?.showInactive())
  refreshMenu()

  screen.on('display-metrics-changed', fitDisplay)
  screen.on('display-added', fitDisplay)
  screen.on('display-removed', fitDisplay)
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => win?.showInactive())
  // 确认框关掉时还没有窗口，不能因此退出；退出只走菜单
  app.on('window-all-closed', () => {})
  void start()
} else {
  app.quit()
}
