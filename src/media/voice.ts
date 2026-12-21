/**
 * Keeps the part of the sound where voices are, roughly 180 Hz to 4 kHz, before
 * loudness is measured. A fan or air conditioner is mostly below that, so it no
 * longer hides the pauses. Only the measuring uses this. Your sound is untouched.
 */
export class VoiceBand {
  private readonly stages: { b0: number; b1: number; b2: number; a1: number; a2: number; x1: number; x2: number; y1: number; y2: number }[]

  constructor(sampleRate: number) {
    const stage = (type: 'high' | 'low', hz: number) => {
      const w = (2 * Math.PI * Math.min(hz, sampleRate * 0.45)) / sampleRate
      const cos = Math.cos(w)
      const alpha = Math.sin(w) / Math.SQRT2
      const a0 = 1 + alpha
      const edge = type === 'high' ? (1 + cos) / 2 : (1 - cos) / 2
      return { b0: edge / a0, b1: (type === 'high' ? -2 : 2) * edge / a0, b2: edge / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0, x1: 0, x2: 0, y1: 0, y2: 0 }
    }
    this.stages = [stage('high', 180), stage('high', 180), stage('low', 4000)]
  }

  /** Filters in place. Call with consecutive blocks of one channel. */
  run(x: Float32Array, n: number) {
    for (const s of this.stages) {
      let { x1, x2, y1, y2 } = s
      for (let i = 0; i < n; i++) {
        const v = x[i]
        const y = s.b0 * v + s.b1 * x1 + s.b2 * x2 - s.a1 * y1 - s.a2 * y2
        x2 = x1
        x1 = v
        y2 = y1
        // Tiny leftovers slow some processors down badly.
        y1 = Math.abs(y) < 1e-20 ? 0 : y
        x[i] = y
      }
      Object.assign(s, { x1, x2, y1, y2 })
    }
  }
}
