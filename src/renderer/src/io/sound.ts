import type { TrayStyle } from '../../../shared/bridge'

/** 灰落在各种烟灰缸里：清脆的音高、余音多长、多响 */
const TRAY_TONE: Record<TrayStyle, [frequency: number, seconds: number, volume: number]> = {
  ceramic: [1350, 0.05, 0.03],
  celadon: [1750, 0.08, 0.03],
  black: [1150, 0.05, 0.03],
  steel: [3100, 0.24, 0.022],
  porcelain: [2250, 0.1, 0.028]
}

/** 全部声音实时合成，不带音频素材。 */

interface Loop {
  gain: GainNode
  filter: BiquadFilterNode
}

export class Sound {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private noise: AudioBuffer | null = null
  private draw: Loop | null = null
  private flame: Loop | null = null
  private breath: Loop | null = null
  private muted = false

  /** 必须在用户点击之后调用，浏览器内核才允许出声。 */
  unlock(): void {
    if (this.ctx) {
      void this.ctx.resume()
      return
    }
    const ctx = new AudioContext()
    this.ctx = ctx
    this.master = ctx.createGain()
    this.master.gain.value = this.muted ? 0 : 0.8
    this.master.connect(ctx.destination)

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
    const data = this.noise.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1

    this.draw = this.loop('bandpass', 5200, 0.7)
    this.flame = this.loop('lowpass', 420, 0.5)
    // 呼气声避开 150Hz 以下，免得从音箱回到麦克风被当成吹气
    this.breath = this.loop('bandpass', 950, 0.6)
  }

  /** 窗口不可见时画面循环会停，持续音要一起停。 */
  setHidden(hidden: boolean): void {
    if (hidden) void this.ctx?.suspend()
    else void this.ctx?.resume()
  }

  setMuted(muted: boolean): void {
    this.muted = muted
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.8, this.ctx.currentTime, 0.03)
    }
  }

  /** 每帧更新持续音。 */
  update(dt: number, levels: { draw: number; burning: boolean; flame: number; breath: number }): void {
    if (!this.ctx) return
    this.level(this.draw, levels.draw * 0.05)
    this.level(this.flame, levels.flame * 0.16)
    this.level(this.breath, levels.breath * 0.09)
    // 烟丝的噼啪声：吸的时候密，搁着时偶尔一下
    const perSecond = levels.burning ? 0.35 + levels.draw * 38 : 0
    if (Math.random() < perSecond * Math.min(dt, 0.05)) {
      this.burst(2500 + Math.random() * 5000, 0.012, 0.03 + Math.random() * 0.1 * (0.3 + levels.draw))
    }
  }

  lighter(): void {
    this.burst(3200, 0.05, 0.3)
    this.burst(6500, 0.09, 0.16, 0.03)
    this.thump(190, 0.05, 0.12)
  }

  lighterClose(): void {
    this.burst(2400, 0.03, 0.16)
  }

  catchFire(): void {
    this.burst(3800, 0.35, 0.09)
  }

  pull(): void {
    this.burst(1700, 0.14, 0.09)
  }

  rest(): void {
    this.thump(900, 0.03, 0.05)
    this.burst(2600, 0.02, 0.05)
  }

  /** 灰落地。tray 为 null 是落在桌面上，只有闷闷一声。 */
  ash(tray: TrayStyle | null): void {
    this.burst(tray === 'steel' ? 1500 : 900, 0.07, tray ? 0.06 : 0.07)
    if (!tray) return
    const [frequency, seconds, volume] = TRAY_TONE[tray]
    const vary = 0.94 + Math.random() * 0.12
    this.chime(frequency * vary, seconds, volume)
    // 再高一点的泛音，不成整数倍才像敲在实物上
    this.chime(frequency * vary * 2.76, seconds * 0.6, volume * 0.4)
  }

  /** 手扫过桌面 */
  sweep(): void {
    this.burst(1500 + Math.random() * 1400, 0.1, 0.035)
  }

  /** 一缸烟头倒出去 */
  dump(): void {
    this.burst(1300, 0.45, 0.2)
    for (let i = 0; i < 6; i++) this.burst(700 + Math.random() * 1600, 0.05, 0.12, i * 0.045 + Math.random() * 0.03)
    this.thump(520, 0.08, 0.12)
  }

  puff(): void {
    this.burst(800, 0.32, 0.13)
  }

  crush(strength: number): void {
    this.burst(700 + Math.random() * 1300, 0.07, 0.1 + strength * 0.16)
  }

  ring(): void {
    this.burst(620, 0.16, 0.16)
  }

  snap(): void {
    this.burst(2100, 0.05, 0.4)
    this.thump(320, 0.06, 0.25)
    this.burst(4200, 0.22, 0.1, 0.03)
  }

  out(): void {
    this.burst(4200, 0.55, 0.14)
    this.thump(110, 0.14, 0.32)
  }

  private loop(type: BiquadFilterType, frequency: number, q: number): Loop {
    const ctx = this.ctx!
    const source = ctx.createBufferSource()
    source.buffer = this.noise
    source.loop = true
    const filter = ctx.createBiquadFilter()
    filter.type = type
    filter.frequency.value = frequency
    filter.Q.value = q
    const gain = ctx.createGain()
    gain.gain.value = 0
    source.connect(filter).connect(gain).connect(this.master!)
    source.start(0, Math.random())
    return { gain, filter }
  }

  private level(loop: Loop | null, value: number): void {
    loop?.gain.gain.setTargetAtTime(value, this.ctx!.currentTime, 0.05)
  }

  private burst(frequency: number, seconds: number, volume: number, delay = 0): void {
    if (!this.ctx || !this.master) return
    const at = this.ctx.currentTime + delay
    const source = this.ctx.createBufferSource()
    source.buffer = this.noise
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = frequency
    filter.Q.value = 0.9
    const gain = this.ctx.createGain()
    gain.gain.setValueAtTime(volume, at)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds)
    source.connect(filter).connect(gain).connect(this.master)
    source.start(at, Math.random() * 1.2, seconds + 0.05)
  }

  private chime(frequency: number, seconds: number, volume: number): void {
    if (!this.ctx || !this.master) return
    const at = this.ctx.currentTime
    const osc = this.ctx.createOscillator()
    osc.frequency.value = frequency
    const gain = this.ctx.createGain()
    gain.gain.setValueAtTime(volume, at)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds)
    osc.connect(gain).connect(this.master)
    osc.start(at)
    osc.stop(at + seconds + 0.02)
  }

  private thump(frequency: number, seconds: number, volume: number): void {
    if (!this.ctx || !this.master) return
    const at = this.ctx.currentTime
    const osc = this.ctx.createOscillator()
    osc.frequency.setValueAtTime(frequency, at)
    osc.frequency.exponentialRampToValueAtTime(frequency * 0.5, at + seconds)
    const gain = this.ctx.createGain()
    gain.gain.setValueAtTime(volume, at)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds)
    osc.connect(gain).connect(this.master)
    osc.start(at)
    osc.stop(at + seconds + 0.02)
  }
}
