import { invert, normalise, subtract, type Range } from './ranges'

/** Loudness readings per second. */
export const RATE = 100
export const FLOOR_DB = -72

export const toDb = (rms: number) => (rms > 0 ? Math.max(FLOOR_DB, 20 * Math.log10(rms)) : FLOOR_DB)

export interface CutSettings {
  /** Quieter than this is silence. Null means pick a level from the recording. */
  threshold: number | null
  /** Shorter pauses stay in. */
  minSilence: number
  /** Silence left on each side of speech. */
  pad: number
}

/** A hand-made change laid over the automatic cuts, in the order it was made. */
export interface Edit extends Range {
  keep: boolean
}

/** Picks a level between the room noise and the voice. */
export function autoThreshold(db: ArrayLike<number>) {
  if (!db.length) return -40
  const sorted = Float32Array.from(db).sort()
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]
  const room = at(0.1)
  const voice = at(0.9)
  if (voice - room < 6) return Math.max(FLOOR_DB, Math.round(voice - 18))
  return Math.round(Math.max(FLOOR_DB + 2, Math.min(room + (voice - room) * 0.4, voice - 12)))
}

/** Stretches with a voice in them. Clicks shorter than 60 ms do not count. */
export function findSpeech(db: ArrayLike<number>, threshold: number, minSilence: number): Range[] {
  const raw: Range[] = []
  let from = -1
  for (let i = 0; i <= db.length; i++) {
    const loud = i < db.length && db[i] >= threshold
    if (loud && from < 0) from = i
    if (!loud && from >= 0) {
      raw.push({ start: from / RATE, end: i / RATE })
      from = -1
    }
  }
  // Join across the tiny gaps inside words before judging what is a click.
  const join = (xs: Range[], gap: number) => {
    const out: Range[] = []
    for (const r of xs) {
      const last = out.at(-1)
      if (last && r.start - last.end < gap - 1e-9) last.end = r.end
      else out.push({ ...r })
    }
    return out
  }
  return join(
    join(raw, Math.min(0.08, minSilence)).filter((r) => r.end - r.start >= 0.06),
    minSilence,
  )
}

export function autoCuts(db: ArrayLike<number>, duration: number, s: CutSettings): Range[] {
  const speech = findSpeech(db, s.threshold ?? autoThreshold(db), s.minSilence)
  // A recording with no voice at all is left alone rather than deleted.
  if (!speech.length) return []
  return invert(normalise(speech.map((r) => ({ start: r.start - s.pad, end: r.end + s.pad })), duration), duration).filter((r) => r.end - r.start >= 0.04)
}

export function applyEdits(cuts: Range[], edits: Edit[], duration: number): Range[] {
  let out = cuts
  for (const e of edits) out = e.keep ? subtract(out, e) : normalise([...out, e], duration)
  return normalise(out, duration).filter((r) => r.end - r.start > 0.005)
}

/** What survives. Slivers too short to see are dropped with the cuts around them. */
export function keptRanges(cuts: Range[], duration: number): Range[] {
  return invert(cuts, duration).filter((r) => r.end - r.start >= 0.05)
}
