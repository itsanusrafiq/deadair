import { signal } from '@preact/signals'
import { useEffect, useRef } from 'preact/hooks'
import { outputSize } from '../core/project'
import { rangeAt } from '../core/ranges'
import { drawOverlay, drawPicture, loadFonts } from '../media/draw'
import { Icon } from './icons'
import { nudge, pictureTick, previewBroken, toggle, video } from './player'
import { captionsOut, clock, kept, playhead, playing, project, setFrame, setStyle, source, timeline } from './store'

const fontTick = signal(0)
export const guides = signal(false)

export function Preview() {
  const ref = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ mode: 'caption' | 'picture'; x: number; y: number; from: { x: number; y: number }; cy: number } | null>(null)
  const s = source.value!
  const p = project.value
  const size = outputSize(p.frame.aspect, s.width, s.height, 540)
  const t = playhead.value
  const out = timeline.value.toOutput(t)

  const letters = p.hook.text + p.captions.map((c) => c.text).join('')
  useEffect(() => {
    let live = true
    void loadFonts(p.style.font, letters).then(() => live && (fontTick.value = fontTick.peek() + 1))
    return () => void (live = false)
  }, [p.style.font, letters])

  const picture = pictureTick.value
  const fonts = fontTick.value
  const caps = captionsOut.value
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const ctx = c.getContext('2d', { alpha: false })!
    const shot = { ...size, sourceWidth: s.width, sourceHeight: s.height, closer: rangeAt(kept.value, t) % 2 === 1 }
    if (video.readyState >= 2) drawPicture(ctx, (k, ...a) => k.drawImage(video, ...a), shot, p.frame)
    drawOverlay(ctx, size.width, size.height, out, caps, p)
  }, [picture, fonts, p, caps, t, size.width, size.height])

  const down = (e: PointerEvent) => {
    const box = ref.current!.getBoundingClientRect()
    const y = (e.clientY - box.top) / box.height
    const onCaption = p.style.show && p.captions.length > 0 && Math.abs(y - p.style.y) < 0.07
    drag.current = { mode: onCaption ? 'caption' : 'picture', x: e.clientX, y: e.clientY, from: { x: p.frame.x, y: p.frame.y }, cy: p.style.y }
    ref.current!.setPointerCapture(e.pointerId)
  }
  const move = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    const box = ref.current!.getBoundingClientRect()
    const dx = (e.clientX - d.x) / box.width
    const dy = (e.clientY - d.y) / box.height
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
    if (d.mode === 'caption') setStyle({ y: clamp(d.cy + dy, 0.05, 0.95) }, 'caption-y')
    else if (p.frame.fill) {
      // Convert a drag on screen to a share of the room the crop has to move in.
      const scale = Math.max(size.width / s.width, size.height / s.height) * p.frame.zoom
      const roomX = (s.width * scale - size.width) / 2 / size.width
      const roomY = (s.height * scale - size.height) / 2 / size.height
      setFrame({ x: roomX > 0.001 ? clamp(d.from.x - dx / roomX, -1, 1) : d.from.x, y: roomY > 0.001 ? clamp(d.from.y - dy / roomY, -1, 1) : d.from.y }, 'pan')
    }
  }
  const up = () => (drag.current = null)

  return (
    <section class="stage" aria-label="Preview">
      <div class="screen" style={{ aspectRatio: `${size.width} / ${size.height}`, '--ar': size.width / size.height }}>
        <canvas ref={ref} width={size.width} height={size.height} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} role="img" aria-label="Your video with cuts, framing and captions" />
        {guides.value && size.height > size.width * 1.5 && (
          <div class="guides" aria-hidden="true">
            <i class="g-top" />
            <i class="g-side" />
            <i class="g-bottom" />
          </div>
        )}
        {previewBroken.value && <p class="broken">This browser can edit and export this file but cannot play it here. The cuts still work.</p>}
      </div>
      <div class="transport">
        <button class="ghost" onClick={() => nudge(-5)} aria-label="Back 5 seconds"><Icon name="prev" /></button>
        <button class="play" onClick={toggle} aria-label={playing.value ? 'Pause' : 'Play'} disabled={!kept.value.length || previewBroken.value}><Icon name={playing.value ? 'pause' : 'play'} /></button>
        <button class="ghost" onClick={() => nudge(5)} aria-label="Forward 5 seconds"><Icon name="next" /></button>
        <span class="time"><b>{clock(out, true)}</b> of {clock(timeline.value.duration, true)}</span>
      </div>
    </section>
  )
}
