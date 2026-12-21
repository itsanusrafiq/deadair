import type { Range } from './ranges'

/** Converts between the original recording and the finished cut. */
export class Timeline {
  readonly starts: number[] = []
  readonly duration: number

  constructor(readonly kept: Range[]) {
    let at = 0
    for (const r of kept) {
      this.starts.push(at)
      at += r.end - r.start
    }
    this.duration = at
  }

  /** Where an original moment lands. Moments inside a cut land on the join. */
  toOutput(t: number) {
    let lo = 0
    let hi = this.kept.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.kept[mid].start <= t) lo = mid + 1
      else hi = mid
    }
    if (!lo) return 0
    const r = this.kept[lo - 1]
    return this.starts[lo - 1] + Math.min(t, r.end) - r.start
  }

  toSource(out: number) {
    if (!this.kept.length) return 0
    let i = this.starts.length - 1
    while (i > 0 && this.starts[i] > out) i--
    const r = this.kept[i]
    return Math.min(r.end, r.start + Math.max(0, out - this.starts[i]))
  }
}
