import { length, type Range } from './ranges'
import type { Timeline } from './timeline'

/** Timed against the original recording, so captions follow when cuts change. */
export interface Caption extends Range {
  id: string
  text: string
}

export interface Word extends Range {
  text: string
}

const PAUSE_MARK = /[.!?…:;,،؛؟۔।॥]["'”’)]*$/u
const FULL_STOP = /[.!?…؟۔।॥]["'”’)]*$/u

export const splitWords = (text: string) => text.normalize('NFC').split(/\s+/u).filter((w) => /[\p{L}\p{N}\p{S}]/u.test(w))

/** Rough time a word takes to say. Digits are read out, so they count for more. */
export function weight(word: string) {
  const letters = word.match(/\p{L}/gu)?.length ?? 0
  const digits = word.match(/\p{N}/gu)?.length ?? 0
  return 1.5 + letters + digits * 3
}

/** Spreads words across a stretch of time by how long each takes to say. */
export function spread(words: string[], start: number, end: number): Word[] {
  const total = words.reduce((s, w) => s + weight(w), 0) || 1
  let at = start
  return words.map((text) => {
    const from = at
    at += ((end - start) * weight(text)) / total
    return { text, start: from, end: at }
  })
}

/**
 * Lines a script up with the voice. Every pause has to fall between two words,
 * preferably at punctuation, so the timing is corrected at each breath instead
 * of drifting. Returns one group of words per stretch of speech.
 */
export function alignScript(words: string[], speech: Range[]): Word[][] {
  const spoken = length(speech)
  if (!words.length || !spoken) return []
  const sum = [0]
  for (const w of words) sum.push(sum.at(-1)! + weight(w))
  const perSecond = sum.at(-1)! / spoken
  const n = words.length
  const reach = 14

  let expected = 0
  let prev = new Map<number, number>([[0, 0]])
  const back: Map<number, number>[] = []
  speech.forEach((r, j) => {
    const want = (r.end - r.start) * perSecond
    expected += want
    let centre = 0
    let hi = n
    while (centre < hi) {
      const mid = (centre + hi) >> 1
      if (sum[mid] < expected) centre = mid + 1
      else hi = mid
    }
    const last = j === speech.length - 1
    const gap = last ? 0 : Math.min(1, speech[j + 1].start - r.end)
    const next = new Map<number, number>()
    const from = new Map<number, number>()
    const lo = last ? n : Math.max(0, centre - reach)
    for (let b = lo; b <= Math.min(n, last ? n : centre + reach); b++) {
      const w = words[b - 1] ?? ''
      const bonus = FULL_STOP.test(w) ? 1.2 : PAUSE_MARK.test(w) ? 0.7 : 0
      for (const [a, cost] of prev) {
        if (a > b) continue
        const miss = (sum[b] - sum[a] - want) / (want + 6)
        const c = cost + miss * miss * 4 - bonus * (0.4 + gap) + (a === b ? 0.8 : 0)
        if (c < (next.get(b) ?? Infinity)) next.set(b, c), from.set(b, a)
      }
    }
    prev = next
    back.push(from)
  })

  const ends = [n]
  for (let j = speech.length - 1; j > 0; j--) ends.unshift(back[j].get(ends[0]) ?? 0)
  return speech.map((r, j) => spread(words.slice(j ? ends[j - 1] : 0, ends[j]), r.start, r.end)).filter((g) => g.length)
}

export interface Chunking {
  maxWords: number
  maxChars: number
}

let counter = 0
export const newId = () => `${Date.now().toString(36)}${(counter++).toString(36)}`

/** Shares a phrase out evenly, so five words become 3 + 2 and not 4 + 1. */
function evenLines(phrase: Word[], maxWords: number, maxChars: number) {
  if (!phrase.length) return []
  const chars = (ws: Word[]) => ws.reduce((s, w) => s + w.text.length + 1, -1)
  for (let n = Math.ceil(phrase.length / maxWords); n < phrase.length; n++) {
    const lines = Array.from({ length: n }, (_, i) => phrase.slice(Math.round((i * phrase.length) / n), Math.round(((i + 1) * phrase.length) / n)))
    if (lines.every((l) => l.length <= maxWords && (l.length === 1 || chars(l) <= maxChars))) return lines
  }
  return phrase.map((w) => [w])
}

/** Groups timed words into on-screen captions. */
export function chunk(groups: Word[][], { maxWords, maxChars }: Chunking): Caption[] {
  const out: Caption[] = []
  for (const group of groups) {
    let phrase: Word[] = []
    const flush = () => {
      for (const line of evenLines(phrase, maxWords, maxChars)) out.push({ id: newId(), start: line[0].start, end: line.at(-1)!.end, text: line.map((w) => w.text).join(' ') })
      phrase = []
    }
    for (const w of group) {
      phrase.push(w)
      if (FULL_STOP.test(w.text) || (PAUSE_MARK.test(w.text) && phrase.length > 1)) flush()
    }
    flush()
  }
  return holdShortGaps(joinStrays(out, { maxWords, maxChars }))
}

/** A short breath mid-sentence should not leave one word flashing up on its own. */
function joinStrays(captions: Caption[], { maxWords, maxChars }: Chunking) {
  const out: Caption[] = []
  for (const c of captions) {
    const last = out.at(-1)
    const [a, b] = [last ? splitWords(last.text).length : 0, splitWords(c.text).length]
    const fits = last && a + b <= maxWords && last.text.length + 1 + c.text.length <= maxChars
    if (last && fits && (a === 1 || b === 1) && c.start - last.end < 0.45 && !PAUSE_MARK.test(last.text)) {
      last.text += ` ${c.text}`
      last.end = c.end
    } else out.push(c)
  }
  return out
}

/** Keeps a caption up through a short breath so the text does not flicker. */
function holdShortGaps(captions: Caption[]) {
  captions.forEach((c, i) => {
    const next = captions[i + 1]
    if (next && next.start - c.end < 0.35) c.end = next.start
  })
  return captions
}

export function captionsFromScript(script: string, speech: Range[], chunking: Chunking) {
  return chunk(alignScript(splitWords(script), speech), chunking)
}

const TIME = /(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})/

/** Reads SRT or WebVTT. Broken blocks are skipped. */
export function parseSubtitles(file: string): Caption[] {
  const out: Caption[] = []
  for (const block of file.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/)) {
    const lines = block.split('\n')
    const i = lines.findIndex((l) => TIME.test(l))
    if (i < 0) continue
    const m = TIME.exec(lines[i])!
    const sec = (h: string, mi: string, s: string, f: string) => +(h ?? 0) * 3600 + +mi * 60 + +s + +f.padEnd(3, '0') / 1000
    const start = sec(m[1], m[2], m[3], m[4])
    const end = sec(m[5], m[6], m[7], m[8])
    const text = lines.slice(i + 1).join(' ').replace(/<[^>]*>|\{\\[^}]*\}/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim()
    if (text && end > start) out.push({ id: newId(), start, end, text })
  }
  return out.sort((a, b) => a.start - b.start)
}

const stamp = (t: number) => {
  const ms = Math.max(0, Math.round(t * 1000))
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${p(Math.floor(ms / 3_600_000))}:${p(Math.floor(ms / 60_000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`
}

/** Captions as they fall in the finished cut. Ones that were cut away are gone. */
export function onOutput(captions: Caption[], tl: Timeline): Caption[] {
  return captions.map((c) => ({ ...c, start: tl.toOutput(c.start), end: tl.toOutput(c.end) })).filter((c) => c.end - c.start > 0.03)
}

export const formatSrt = (captions: Caption[]) => captions.map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.text}\n`).join('\n')

export function captionAt(captions: Caption[], t: number): Caption | null {
  for (let i = captions.length - 1; i >= 0; i--) if (captions[i].start <= t) return t < captions[i].end ? captions[i] : null
  return null
}
