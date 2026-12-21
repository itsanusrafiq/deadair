/** A stretch of the original recording, in seconds. */
export interface Range {
  start: number
  end: number
}

/** Sorted, clamped and merged. Touching ranges become one. */
export function normalise(ranges: Range[], duration = Infinity): Range[] {
  const xs = ranges
    .map((r) => ({ start: Math.max(0, r.start), end: Math.min(duration, r.end) }))
    .filter((r) => r.end > r.start)
    .sort((a, b) => a.start - b.start)
  const out: Range[] = []
  for (const r of xs) {
    const last = out.at(-1)
    if (last && r.start <= last.end + 1e-6) last.end = Math.max(last.end, r.end)
    else out.push(r)
  }
  return out
}

export function subtract(ranges: Range[], hole: Range): Range[] {
  return ranges.flatMap((r) => {
    if (hole.end <= r.start || hole.start >= r.end) return [r]
    const parts = [
      { start: r.start, end: hole.start },
      { start: hole.end, end: r.end },
    ]
    return parts.filter((p) => p.end > p.start)
  })
}

export function invert(ranges: Range[], duration: number): Range[] {
  let at = 0
  const out: Range[] = []
  for (const r of normalise(ranges, duration)) {
    if (r.start > at) out.push({ start: at, end: r.start })
    at = r.end
  }
  if (at < duration) out.push({ start: at, end: duration })
  return out
}

export function intersect(a: Range[], b: Range[]): Range[] {
  const out: Range[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    const start = Math.max(a[i].start, b[j].start)
    const end = Math.min(a[i].end, b[j].end)
    if (end > start) out.push({ start, end })
    if (a[i].end < b[j].end) i++
    else j++
  }
  return out
}

export const length = (ranges: Range[]) => ranges.reduce((s, r) => s + r.end - r.start, 0)

/** The range holding t, by binary search. */
export function rangeAt(ranges: Range[], t: number): number {
  let lo = 0
  let hi = ranges.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (t < ranges[mid].start) hi = mid - 1
    else if (t >= ranges[mid].end) lo = mid + 1
    else return mid
  }
  return -1
}
