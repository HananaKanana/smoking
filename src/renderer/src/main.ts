import type { Bridge } from '../../shared/bridge'
import { App } from './app'

declare global {
  interface Window {
    bridge: Bridge
  }
}

const app = new App(
  document.querySelector<HTMLCanvasElement>('#stage')!,
  document.querySelector<SVGSVGElement>('#mouth')!,
  window.bridge
)

app.breath.onChange = (active) => window.bridge.micChanged(active)

async function setMic(on: boolean): Promise<void> {
  if (!on) return app.breath.stop()
  try {
    await app.breath.start()
  } catch (error) {
    const denied = error instanceof DOMException && error.name === 'NotAllowedError'
    window.bridge.micChanged(false, denied ? '请在系统设置里允许使用麦克风' : '没有可用的麦克风')
  }
}

window.bridge.onCommand((command) => {
  switch (command.type) {
    case 'sound':
      return app.sound.setMuted(!command.on)
    case 'mic':
      return void setMic(command.on)
    case 'scale':
      return app.setScale(command.value)
    case 'tray':
      return app.setTrayStyle(command.style)
    case 'quota':
      return app.setQuota(command.quota)
    case 'home':
      return app.goHome()
    case 'empty':
      return app.emptyAshtray()
  }
})
window.bridge.ready()
