import { nativeImage, type NativeImage } from 'electron'

/** 一支冒烟的烟，直接画成像素，省去图片文件。 */
export function createTrayIcon(): NativeImage {
  const size = 36
  const mac = process.platform === 'darwin'
  const pixels = Buffer.alloc(size * size * 4)
  const dot = (x: number, y: number, [r, g, b]: number[], alpha = 255): void => {
    const i = (Math.round(y) * size + Math.round(x)) * 4
    // createFromBitmap 用 BGRA；菜单栏模板图只看透明度
    pixels.set(mac ? [0, 0, 0, alpha] : [b, g, r, alpha], i)
  }
  for (let y = 24; y < 30; y++) {
    for (let x = 3; x < 33; x++) {
      if (x === 12 || x === 13) continue
      dot(x, y, x < 12 ? [214, 150, 84] : x > 29 ? [240, 90, 30] : [240, 238, 232])
    }
  }
  for (let y = 5; y < 21; y++) {
    const x = 28 + Math.sin((y - 5) * 0.42) * 3
    for (let k = 0; k < 3; k++) dot(x + k, y, [190, 196, 205])
  }
  const icon = nativeImage.createFromBitmap(pixels, { width: size, height: size, scaleFactor: 2 })
  if (mac) icon.setTemplateImage(true)
  return icon
}
