/**
 * 用麦克风判断有没有在吹气。只在内存里看频谱，不录音、不保存、不上传。
 * 吹气打在麦克风上会产生很强的低频（20–150Hz）气流噪声，说话在这一段弱得多。
 */
export class BreathSensor {
  /** 吹气强度 0..1 */
  strength = 0
  /** 开关状态变化，包括设备被拔掉 */
  onChange: (active: boolean) => void = () => {}
  private stream: MediaStream | null = null
  private context: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private bins = new Float32Array(0)
  private floorDb = -60
  private warmupS = 0
  private aboveS = 0

  get active(): boolean {
    return this.analyser !== null
  }

  async start(): Promise<void> {
    if (this.active) return
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
    })
    const context = new AudioContext()
    const analyser = context.createAnalyser()
    analyser.fftSize = 2048
    analyser.smoothingTimeConstant = 0.4
    context.createMediaStreamSource(stream).connect(analyser)
    this.stream = stream
    this.context = context
    this.analyser = analyser
    this.bins = new Float32Array(analyser.frequencyBinCount)
    this.warmupS = 0
    this.aboveS = 0
    // 设备被拔掉时自动退回按键
    stream.getAudioTracks()[0]?.addEventListener('ended', () => this.stop())
    this.onChange(true)
  }

  stop(): void {
    this.stream?.getTracks().forEach((track) => track.stop())
    void this.context?.close()
    this.stream = null
    this.context = null
    this.analyser = null
    this.strength = 0
    this.onChange(false)
  }

  update(dt: number): void {
    if (!this.analyser || !this.context) return
    this.analyser.getFloatFrequencyData(this.bins)
    const hz = this.context.sampleRate / this.analyser.fftSize
    const from = Math.max(1, Math.round(20 / hz))
    const to = Math.max(from + 1, Math.round(150 / hz))
    let sum = 0
    for (let i = from; i <= to; i++) sum += Math.max(-120, this.bins[i])
    const db = sum / (to - from + 1)

    // 有些设备（如蓝牙耳机）过一会儿才有声音，之前的静音不能当底噪
    if (this.warmupS === 0 && db < -119) return
    // 头半秒只用来估计环境底噪
    if (this.warmupS < 0.5) {
      this.floorDb = this.warmupS === 0 ? db : this.floorDb + (db - this.floorDb) * 0.2
      this.warmupS += dt
      return
    }
    // 底噪向下跟得快、向上跟得慢，吹气时不会把自己当成底噪
    const rate = db < this.floorDb ? 3 : 0.04
    this.floorDb += (db - this.floorDb) * Math.min(1, dt * rate)

    const raw = Math.min(1, Math.max(0, (db - this.floorDb - 14) / 22))
    this.aboveS = raw > 0 ? this.aboveS + dt : 0
    const target = this.aboveS > 0.08 ? 0.3 + raw * 0.7 : 0
    this.strength += (target - this.strength) * Math.min(1, dt * 12)
  }
}
