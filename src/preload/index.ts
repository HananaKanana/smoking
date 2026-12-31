import { contextBridge, ipcRenderer } from 'electron'
import type { Bridge, Command } from '../shared/bridge'

const bridge: Bridge = {
  ready: () => ipcRenderer.send('ready'),
  setInteractive: (on) => ipcRenderer.send('interactive', on),
  openMenu: () => ipcRenderer.send('menu'),
  micChanged: (active, error) => ipcRenderer.send('mic', active, error),
  onCommand: (listener) => {
    ipcRenderer.on('command', (_event, command: Command) => listener(command))
  }
}

contextBridge.exposeInMainWorld('bridge', bridge)
