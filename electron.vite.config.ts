import { defineConfig } from 'electron-vite'

export default defineConfig({
  main: {},
  // 沙箱里的 preload 只能是 CommonJS
  preload: {
    build: { rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } } }
  },
  renderer: {}
})
