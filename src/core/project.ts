import type { Caption } from './captions'
import type { CutSettings, Edit } from './silence'

export type Aspect = '9:16' | '4:5' | '1:1' | '16:9' | 'source'
export type CaptionFont = 'archivo' | 'anton' | 'baloo'
export type CaptionLook = 'outline' | 'box' | 'plain'

export interface CaptionStyle {
  show: boolean
  font: CaptionFont
  look: CaptionLook
  /** Text height as a share of frame width. */
  size: number
  /** 0 is the top of the frame, 1 the bottom. */
  y: number
  color: string
  accent: string
  highlight: boolean
  upper: boolean
}

export interface Project {
  cut: CutSettings
  edits: Edit[]
  script: string
  maxWords: number
  captions: Caption[]
  style: CaptionStyle
  frame: { aspect: Aspect; fill: boolean; x: number; y: number; zoom: number; punch: number }
  hook: { text: string; seconds: number }
  level: boolean
  /** Music loudness next to the voice, 0 to 1. */
  music: number
}

export const defaultProject = (): Project => ({
  cut: { threshold: null, minSilence: 0.45, pad: 0.1 },
  edits: [],
  script: '',
  maxWords: 4,
  captions: [],
  style: { show: true, font: 'archivo', look: 'outline', size: 0.075, y: 0.73, color: '#ffffff', accent: '#ffd60a', highlight: true, upper: false },
  frame: { aspect: '9:16', fill: true, x: 0, y: 0, zoom: 1, punch: 0 },
  hook: { text: '', seconds: 3 },
  level: true,
  music: 0.12,
})

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d)
const one = <T extends string>(v: unknown, xs: readonly T[], d: T) => (xs.includes(v as T) ? (v as T) : d)
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d)
const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : d)
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const list = (v: unknown) => (Array.isArray(v) ? v.map(obj) : [])

/** Rebuilds a saved project field by field, so an old or damaged save cannot break the editor. */
export function cleanProject(raw: unknown): Project {
  const d = defaultProject()
  const p = obj(raw)
  const cut = obj(p.cut)
  const st = obj(p.style)
  const fr = obj(p.frame)
  const hk = obj(p.hook)
  const span = (e: Record<string, unknown>) => ({ start: num(e.start, 0, 1e6, 0), end: num(e.end, 0, 1e6, 0) })
  return {
    cut: { threshold: cut.threshold == null ? null : num(cut.threshold, -72, 0, -40), minSilence: num(cut.minSilence, 0.1, 5, d.cut.minSilence), pad: num(cut.pad, 0, 1, d.cut.pad) },
    edits: list(p.edits).map((e) => ({ ...span(e), keep: e.keep === true })).filter((e) => e.end > e.start),
    script: str(p.script, 200_000),
    maxWords: Math.round(num(p.maxWords, 1, 12, d.maxWords)),
    captions: list(p.captions).map((c, i) => ({ id: str(c.id, 40) || `c${i}`, text: str(c.text, 500), ...span(c) })).filter((c) => c.end > c.start),
    style: {
      show: bool(st.show, d.style.show),
      font: one(st.font, ['archivo', 'anton', 'baloo'], d.style.font),
      look: one(st.look, ['outline', 'box', 'plain'], d.style.look),
      size: num(st.size, 0.03, 0.16, d.style.size),
      y: num(st.y, 0.05, 0.95, d.style.y),
      color: hex(st.color, d.style.color),
      accent: hex(st.accent, d.style.accent),
      highlight: bool(st.highlight, d.style.highlight),
      upper: bool(st.upper, d.style.upper),
    },
    frame: { aspect: one(fr.aspect, ['9:16', '4:5', '1:1', '16:9', 'source'], d.frame.aspect), fill: bool(fr.fill, true), x: num(fr.x, -1, 1, 0), y: num(fr.y, -1, 1, 0), zoom: num(fr.zoom, 1, 3, 1), punch: num(fr.punch, 0, 0.4, 0) },
    hook: { text: str(hk.text, 200), seconds: num(hk.seconds, 1, 15, d.hook.seconds) },
    level: bool(p.level, d.level),
    music: num(p.music, 0, 1, d.music),
  }
}

/** Pixel size of the finished video. Encoders need even numbers. */
export function outputSize(aspect: Aspect, width: number, height: number, short: number) {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)
  const ratio = aspect === 'source' ? width / height : Number(aspect.split(':')[0]) / Number(aspect.split(':')[1])
  return ratio >= 1 ? { width: even(short * ratio), height: even(short) } : { width: even(short), height: even(short / ratio) }
}
