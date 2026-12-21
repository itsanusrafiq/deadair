import { signal, useSignalEffect } from '@preact/signals'
import { useEffect, useRef, useState } from 'preact/hooks'
import { rangeAt } from '../core/ranges'
import { FLOOR_DB, RATE } from '../core/silence'
import type { Project } from '../core/project'
import { Icon } from './icons'
import { seek } from './player'
import { captionsOut, clock, cuts, editRange, keepOnly, mark, markHere, moveEdge, playhead, playing, project, selection, setCut, source, threshold } from './store'

const HEIGHT = 132
const RULER = 20
const WAVE = 88
const LANE = HEIGHT - RULER - WAVE
/** Pixels per second. Zero means fit the whole recording. */
export const zoom = signal(0)
const MAX_ZOOM = 240

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
/** Loudness to a share of half the wave height. The curve gives loud and soft syllables a visible difference. */
const CURVE = 2.2
const tall = (db: number) => Math.max(0.012, ((Math.min(-6, db) - FLOOR_DB) / (-6 - FLOOR_DB)) ** CURVE)

type Drag =
  | { mode: 'edge'; side: 'start' | 'end'; cut: { start: number; end: number }; edits: Project['edits']; moved: boolean; x: number }
  | { mode: 'select'; from: number; moved: boolean; x: number }
  | { mode: 'level' }

export function Tape() {
  const s = source.value!
  const scroller = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<Drag | null>(null)
  const [width, setWidth] = useState(800)
  const [cursor, setCursor] = useState('text')
  const fit = width / s.duration
  const pps = Math.max(fit, zoom.value)
  const full = Math.max(width, s.duration * pps)

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(100, e.contentRect.width)))
    ro.observe(scroller.current!)
    const scheme = matchMedia('(prefers-color-scheme: dark)')
    const redraw = () => draw()
    scheme.addEventListener('change', redraw)
    return () => (ro.disconnect(), scheme.removeEventListener('change', redraw))
  }, [])

  const draw = () => {
    const c = canvas.current
    const box = scroller.current
    if (!c || !box) return
    const dpr = window.devicePixelRatio || 1
    if (c.width !== Math.round(width * dpr) || c.height !== HEIGHT * dpr) (c.width = Math.round(width * dpr)), (c.height = HEIGHT * dpr)
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, width, HEIGHT)
    const left = box.scrollLeft
    const X = (t: number) => t * pps - left
    const from = left / pps
    const to = (left + width) / pps
    const mid = RULER + WAVE / 2

    // Ruler
    g.font = '500 11px "Archivo Variable", sans-serif'
    g.fillStyle = css('--quiet')
    const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800].find((x) => x * pps > 64) ?? 3600
    for (let t = Math.floor(from / step) * step; t <= to; t += step) {
      g.fillRect(Math.round(X(t)), RULER - 5, 1, 5)
      g.fillText(clock(t, step < 1), X(t) + 4, 12)
    }

    // Tape
    g.fillStyle = css('--tape')
    g.fillRect(X(0), RULER, s.duration * pps, WAVE)
    const th = threshold.value
    const loud = css('--wave')
    const soft = css('--wave-quiet')
    for (let x = Math.max(0, Math.floor(X(0))); x < Math.min(width, X(s.duration)); x += 2) {
      const a = Math.floor(((x + left) / pps) * RATE)
      const b = Math.max(a + 1, Math.floor(((x + 2 + left) / pps) * RATE))
      let peak = FLOOR_DB
      for (let i = a; i < b && i < s.db.length; i++) if (s.db[i] > peak) peak = s.db[i]
      const h = tall(peak) * (WAVE / 2 - 5)
      g.fillStyle = peak >= th ? loud : soft
      g.fillRect(x, mid - h, 1.4, h * 2)
    }

    // Cuts are leader tape: red and white, spliced over the recording.
    for (const cut of cuts.value) {
      if (cut.end < from || cut.start > to) continue
      const x0 = Math.max(-20, X(cut.start))
      const x1 = Math.min(width + 20, X(cut.end))
      const w = Math.max(1, x1 - x0)
      g.save()
      g.beginPath()
      g.rect(x0, RULER, w, WAVE)
      g.clip()
      g.globalAlpha = 0.9
      g.fillStyle = css('--leader-white')
      g.fillRect(x0, RULER, w, WAVE)
      g.fillStyle = css('--leader')
      const off = (((X(0) % 20) + 20) % 20) - 20
      for (let x = x0 - ((x0 - off) % 20) - WAVE - 20; x < x1; x += 20) {
        g.beginPath()
        g.moveTo(x, RULER + WAVE)
        g.lineTo(x + 10, RULER + WAVE)
        g.lineTo(x + 10 + WAVE * 0.6, RULER)
        g.lineTo(x + WAVE * 0.6, RULER)
        g.fill()
      }
      g.restore()
    }

    // Selection
    const sel = selection.value
    if (sel) {
      g.fillStyle = css('--splice')
      g.globalAlpha = 0.28
      g.fillRect(X(sel.start), RULER, (sel.end - sel.start) * pps, WAVE)
      g.globalAlpha = 1
      g.fillRect(X(sel.start) - 1, RULER, 2, WAVE)
      g.fillRect(X(sel.end) - 1, RULER, 2, WAVE)
    }

    if (mark.value !== null) {
      const [a, b] = [mark.value, playhead.value].sort((p, q) => p - q)
      g.fillStyle = css('--splice')
      g.globalAlpha = 0.28
      g.fillRect(X(a), RULER, (b - a) * pps, WAVE)
      g.globalAlpha = 1
      g.fillRect(X(mark.value) - 1, RULER, 2, WAVE)
    }

    // Silence level, mirrored like the wave
    const h = tall(th) * (WAVE / 2 - 5)
    g.strokeStyle = css('--level')
    g.lineWidth = 1.5
    g.setLineDash([5, 4])
    g.beginPath()
    for (const y of [mid - h, mid + h]) g.moveTo(0, y), g.lineTo(width, y)
    g.stroke()
    g.setLineDash([])

    // Caption lane
    const lane = RULER + WAVE + 5
    g.font = '500 11px "Archivo Variable", "Baloo Bhaijaan 2 Variable", "Baloo 2 Variable", sans-serif'
    for (const cap of project.value.captions) {
      if (cap.end < from || cap.start > to) continue
      const x = X(cap.start)
      const w = Math.max(2, (cap.end - cap.start) * pps - 1)
      g.fillStyle = css('--chip')
      g.fillRect(x, lane, w, LANE - 6)
      if (w > 24) {
        g.save()
        g.beginPath()
        g.rect(x, lane, w - 3, LANE)
        g.clip()
        g.fillStyle = css('--ink')
        g.textBaseline = 'middle'
        g.fillText(cap.text, x + 4, lane + (LANE - 6) / 2 + 1)
        g.restore()
      }
    }

    // Playhead
    const px = X(playhead.value)
    g.fillStyle = css('--ink')
    g.fillRect(px - 1, 0, 2, HEIGHT)
    g.beginPath()
    g.moveTo(px - 6, 0)
    g.lineTo(px + 6, 0)
    g.lineTo(px, 8)
    g.fill()
  }

  useEffect(draw)
  useSignalEffect(() => {
    // Read here so the drawing follows these without a full re-render.
    void [mark.value, playhead.value, cuts.value, selection.value, threshold.value, project.value.captions, captionsOut.value]
    const box = scroller.current
    if (box && playing.value) {
      const x = playhead.value * pps
      if (x < box.scrollLeft || x > box.scrollLeft + box.clientWidth - 40) box.scrollLeft = x - 60
    }
    draw()
  })

  const setZoom = (next: number, anchorT = playhead.value) => {
    const box = scroller.current!
    const at = anchorT * pps - box.scrollLeft
    zoom.value = next <= fit * 1.01 ? 0 : Math.min(MAX_ZOOM, next)
    const now = Math.max(fit, zoom.value)
    requestAnimationFrame(() => {
      box.scrollLeft = anchorT * now - (at > 0 && at < width ? at : width / 2)
      draw()
    })
  }

  useEffect(() => {
    const box = scroller.current!
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const t = (e.clientX - box.getBoundingClientRect().left + box.scrollLeft) / pps
      setZoom(pps * Math.exp(-e.deltaY * 0.005), t)
    }
    box.addEventListener('wheel', wheel, { passive: false })
    return () => box.removeEventListener('wheel', wheel)
  }, [pps, width])

  const at = (e: PointerEvent) => {
    const box = scroller.current!.getBoundingClientRect()
    return { t: Math.max(0, Math.min(s.duration, (e.clientX - box.left + scroller.current!.scrollLeft) / pps)), y: e.clientY - box.top }
  }
  const edgeNear = (t: number, y: number, touch: boolean) => {
    if (y < RULER || y > RULER + WAVE) return null
    const reach = (touch ? 14 : 6) / pps
    let best: { side: 'start' | 'end'; cut: { start: number; end: number }; d: number } | null = null
    for (const cut of cuts.value) {
      for (const side of ['start', 'end'] as const) {
        const d = Math.abs(cut[side] - t)
        if (d < reach && (!best || d < best.d) && cut[side] > 0 && cut[side] < s.duration) best = { side, cut, d }
      }
    }
    return best
  }
  const nearLevel = (y: number) => {
    const h = tall(threshold.value) * (WAVE / 2 - 5)
    const mid = RULER + WAVE / 2
    return Math.min(Math.abs(y - (mid - h)), Math.abs(y - (mid + h))) < 5
  }
  const levelAt = (y: number) => {
    const share = Math.abs(y - RULER - WAVE / 2) / (WAVE / 2 - 5)
    return Math.round(Math.max(-68, Math.min(-6, FLOOR_DB + share ** (1 / CURVE) * (-6 - FLOOR_DB))))
  }

  const down = (e: PointerEvent) => {
    if (e.button) return
    const { t, y } = at(e)
    const touch = e.pointerType === 'touch'
    const edge = edgeNear(t, y, touch)
    if (edge) drag.current = { mode: 'edge', side: edge.side, cut: edge.cut, edits: project.value.edits, moved: false, x: e.clientX }
    else if (!touch && nearLevel(y)) drag.current = { mode: 'level' }
    else drag.current = { mode: 'select', from: t, moved: false, x: e.clientX }
    if (!touch || edge) canvas.current!.setPointerCapture(e.pointerId)
  }
  const move = (e: PointerEvent) => {
    const { t, y } = at(e)
    const d = drag.current
    if (!d) return setCursor(edgeNear(t, y, false) ? 'ew-resize' : nearLevel(y) ? 'ns-resize' : 'text')
    if (d.mode === 'edge') {
      // A tap near an edge is still a tap.
      if (d.moved || Math.abs(e.clientX - d.x) > 3) (d.moved = true), moveEdge(d.cut, d.side, t, d.edits)
    }
    else if (d.mode === 'level') setCut({ threshold: levelAt(y) }, 'threshold')
    else if (e.pointerType !== 'touch' && (d.moved || Math.abs(e.clientX - d.x) > 5)) {
      d.moved = true
      selection.value = { start: Math.min(d.from, t), end: Math.max(d.from, t) }
    }
  }
  const up = (e: PointerEvent) => {
    const d = drag.current
    drag.current = null
    if (!d || d.mode === 'level' || d.moved) return
    const { t, y } = at(e)
    seek(t)
    const i = rangeAt(cuts.value, t)
    selection.value = mark.value === null && i >= 0 && y > RULER && y < RULER + WAVE ? { ...cuts.value[i] } : null
  }

  const sel = selection.value
  const allCut = sel && cuts.value.some((c) => c.start <= sel.start + 0.001 && c.end >= sel.end - 0.001)
  const act = (keep: boolean) => sel && (editRange(sel.start, sel.end, keep), (selection.value = null))

  return (
    <section class="tape" aria-label="Recording">
      <div class="tape-bar">
        {sel ? (
          <>
            <span><span class="wide-only">{allCut ? 'Cut piece' : 'Selected'}, </span>{(sel.end - sel.start).toFixed(1)} s</span>
            {allCut ? <button class="small" onClick={() => act(true)}>Put back</button> : <button class="small" onClick={() => act(false)}><Icon name="cut" />Cut this</button>}
            {!allCut && cuts.value.some((c) => c.start < sel.end && c.end > sel.start) && <button class="small" onClick={() => act(true)}>Keep all of it</button>}
            {!allCut && <button class="small" onClick={() => (keepOnly(sel.start, sel.end), (selection.value = null))}>Keep only this</button>}
            <button class="small quiet" onClick={() => (selection.value = null)}>Cancel</button>
          </>
        ) : mark.value !== null ? (
          <>
            <span>From {clock(mark.value, true)}</span>
            <button class="small" onClick={markHere} disabled={Math.abs(playhead.value - mark.value) < 0.02}>Select to here</button>
            <button class="small quiet" onClick={() => (mark.value = null)}>Cancel</button>
          </>
        ) : (
          <>
            <button class="small" onClick={markHere}>Select from here</button>
            <span class="quiet-text mouse-only">or drag across the tape. Click a striped piece to put it back.</span>
            <span class="quiet-text touch-only">Tap a striped piece to put it back.</span>
          </>
        )}
        <span class="zoomer">
          <button class="ghost" onClick={() => setZoom(pps / 1.6)} disabled={pps <= fit * 1.01} aria-label="Zoom out"><Icon name="minus" /></button>
          <button class="ghost" onClick={() => setZoom(pps * 1.6)} disabled={pps >= MAX_ZOOM} aria-label="Zoom in"><Icon name="plus" /></button>
        </span>
      </div>
      <div class="reel" ref={scroller} onScroll={draw}>
        <div style={{ width: `${full}px`, height: `${HEIGHT}px` }}>
          <canvas
            ref={canvas}
            style={{ width: `${width}px`, height: `${HEIGHT}px`, cursor }}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={() => (drag.current = null)}
            role="img"
            aria-label={`Loudness over time with ${cuts.value.length} cuts. Use the Cuts panel to go through them with the keyboard.`}
          />
        </div>
      </div>
    </section>
  )
}
