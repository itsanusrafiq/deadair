import '@fontsource/anton/latin-400.css'
import '@fontsource/anton/latin-ext-400.css'
import '@fontsource-variable/baloo-bhaijaan-2/index.css'
import '@fontsource-variable/baloo-2/index.css'
import { captionAt, splitWords, spread, type Caption } from '../core/captions'
import type { CaptionStyle, Project } from '../core/project'

type Ctx = CanvasRenderingContext2D
/** Draws part of the picture (sx, sy, sw, sh) into the frame (dx, dy, dw, dh). */
export type Painter = (ctx: Ctx, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number) => void

// Every stack ends in the two Baloo faces, so Urdu and Hindi always have letters.
const SCRIPTS = '"Baloo Bhaijaan 2 Variable", "Baloo 2 Variable", sans-serif'
export const FONTS: Record<CaptionStyle['font'], { label: string; weight: number; family: string }> = {
  archivo: { label: 'Archivo', weight: 800, family: `"Archivo Variable", ${SCRIPTS}` },
  anton: { label: 'Anton', weight: 400, family: `Anton, ${SCRIPTS}` },
  baloo: { label: 'Baloo', weight: 800, family: SCRIPTS },
}
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/
const TALL = /[\u0590-\u097f\ufb1d-\ufdff\ufe70-\ufeff]/

/** Canvas does not wait for web fonts, so load what the text needs first. */
export async function loadFonts(font: CaptionStyle['font'], text: string) {
  const f = FONTS[font]
  const sample = [...new Set(text)].join('').slice(0, 400) || 'A'
  const faces = f.family.split(', ').slice(0, -1)
  await Promise.all(faces.map((name) => document.fonts.load(`${f.weight} 40px ${name}`, sample).catch(() => [])))
}

let blurCanvas: HTMLCanvasElement | null = null

export interface Shot {
  width: number
  height: number
  sourceWidth: number
  sourceHeight: number
  /** Every other kept piece is drawn a little closer. */
  closer: boolean
}

export function drawPicture(ctx: Ctx, paint: Painter, shot: Shot, frame: Project['frame']) {
  const { width: W, height: H, sourceWidth: w, sourceHeight: h } = shot
  const zoom = frame.zoom * (shot.closer ? 1 + frame.punch : 1)
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, W, H)
  const cover = Math.max(W / w, H / h)
  if (!frame.fill) {
    // Shrinking to a thumbnail and back is a blur that works in every browser.
    blurCanvas ??= document.createElement('canvas')
    const bw = 24
    const bh = Math.max(2, Math.round((bw * H) / W))
    if (blurCanvas.width !== bw || blurCanvas.height !== bh) (blurCanvas.width = bw), (blurCanvas.height = bh)
    const b = blurCanvas.getContext('2d')!
    const sw = W / cover
    const sh = H / cover
    paint(b, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, bw, bh)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(blurCanvas, 0, 0, W, H)
    ctx.fillStyle = 'rgba(0,0,0,.35)'
    ctx.fillRect(0, 0, W, H)
  }
  const scale = (frame.fill ? cover : Math.min(W / w, H / h)) * zoom
  const sw = Math.min(w, W / scale)
  const sh = Math.min(h, H / scale)
  const sx = ((w - sw) / 2) * (1 + frame.x)
  const sy = ((h - sh) / 2) * (1 + frame.y)
  paint(ctx, sx, sy, sw, sh, (W - sw * scale) / 2, (H - sh * scale) / 2, sw * scale, sh * scale)
}

interface Laid {
  text: string
  x: number
  width: number
  i: number
}

function layout(ctx: Ctx, words: string[], maxWidth: number) {
  const space = ctx.measureText(' ').width || 8
  const lines: { words: Laid[]; width: number }[] = []
  let line: Laid[] = []
  let x = 0
  words.forEach((text, i) => {
    const width = ctx.measureText(text).width
    if (line.length && x + space + width > maxWidth) {
      lines.push({ words: line, width: x })
      line = []
      x = 0
    }
    if (line.length) x += space
    line.push({ text, x, width, i })
    x += width
  })
  if (line.length) lines.push({ words: line, width: x })
  return lines
}

interface TextBlock {
  text: string
  y: number
  size: number
  look: CaptionStyle['look']
  font: CaptionStyle['font']
  color: string
  accent: string
  upper: boolean
  /** Index of the word being said, or -1. */
  active: number
  boxColor?: string
}

function drawText(ctx: Ctx, W: number, H: number, b: TextBlock) {
  const words = splitWords(b.upper ? b.text.toLocaleUpperCase() : b.text)
  if (!words.length) return
  const f = FONTS[b.font]
  const max = W * 0.84
  let px = b.size * W
  ctx.save()
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.lineJoin = 'round'
  const rtl = RTL.test(b.text)
  ctx.direction = rtl ? 'rtl' : 'ltr'
  if (rtl) ctx.textAlign = 'right'
  const setFont = () => (ctx.font = `${f.weight} ${px}px ${f.family}`)
  setFont()
  // One very long word still has to fit on screen.
  const widest = Math.max(...words.map((w) => ctx.measureText(w).width))
  if (widest > max) (px *= max / widest), setFont()

  const lines = layout(ctx, words, max)
  const lh = px * (TALL.test(b.text) ? 1.5 : 1.2)
  const total = lines.length * lh
  let y = Math.min(H * 0.98 - total, Math.max(H * 0.02, b.y * H - total / 2)) + lh / 2
  const pad = px * 0.28
  for (const line of lines) {
    const left = (W - line.width) / 2
    if (b.look === 'box') {
      ctx.fillStyle = b.boxColor ?? 'rgba(0,0,0,.82)'
      ctx.beginPath()
      ctx.roundRect(left - pad, y - lh / 2, line.width + pad * 2, lh + 1, px * 0.14)
      ctx.fill()
    }
    for (const w of line.words) {
      const x = rtl ? left + line.width - w.x : left + w.x
      if (b.look === 'outline') {
        ctx.strokeStyle = '#000'
        ctx.lineWidth = px * 0.2
        ctx.strokeText(w.text, x, y)
      }
    }
    // Fills go on after every outline, so one word's outline never covers its neighbour.
    for (const w of line.words) {
      ctx.fillStyle = w.i === b.active ? b.accent : b.color
      ctx.fillText(w.text, rtl ? left + line.width - w.x : left + w.x, y)
    }
    y += lh
  }
  ctx.restore()
}

/** Captions here are timed against the finished cut. */
export function drawOverlay(ctx: Ctx, W: number, H: number, t: number, captions: Caption[], p: Project) {
  if (p.hook.text.trim() && t < p.hook.seconds) {
    drawText(ctx, W, H, { text: p.hook.text, y: 0.2, size: 0.07, look: 'box', font: p.style.font, color: '#111111', accent: '#111111', upper: false, active: -1, boxColor: '#ffffff' })
  }
  if (!p.style.show) return
  const c = captionAt(captions, t)
  if (!c) return
  let active = -1
  if (p.style.highlight) {
    const words = spread(splitWords(c.text), c.start, c.end)
    active = words.length > 1 ? words.findIndex((w) => t < w.end) : -1
  }
  drawText(ctx, W, H, { text: c.text, active, ...p.style })
}
