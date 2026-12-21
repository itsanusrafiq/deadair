import { effect, signal } from '@preact/signals'
import { rangeAt } from '../core/ranges'
import { kept, playhead, playing, source, timeline, videoUrl } from './store'

/** One hidden video element does the decoding and the sound for the preview. */
export const video = document.createElement('video')
video.playsInline = true
video.preload = 'auto'
/** Goes up whenever there is a new picture to draw. */
export const pictureTick = signal(0)
export const previewBroken = signal(false)

const tick = () => (pictureTick.value = pictureTick.peek() + 1)
video.addEventListener('seeked', tick)
video.addEventListener('loadeddata', () => {
  previewBroken.value = false
  video.currentTime = playhead.peek()
  tick()
})
video.addEventListener('error', () => {
  if (video.getAttribute('src')) previewBroken.value = true
})
video.addEventListener('ended', () => pause())

effect(() => {
  const url = videoUrl.value
  if (url) video.src = url
  else {
    video.pause()
    video.removeAttribute('src')
    video.load()
  }
})

let raf = 0
function loop() {
  if (!playing.peek()) return
  const ks = kept.peek()
  const t = video.currentTime
  if (!video.seeking && ks.length) {
    // Jump a touch early, so a slice of the pause is not heard first.
    const i = rangeAt(ks, t + 0.015)
    if (i < 0) {
      const next = ks.find((r) => r.start > t)
      if (!next) {
        playhead.value = ks.at(-1)!.end
        return pause()
      }
      video.currentTime = next.start
    } else playhead.value = t
    tick()
  }
  raf = requestAnimationFrame(loop)
}

export async function play() {
  const ks = kept.peek()
  if (!source.peek() || !ks.length || previewBroken.peek()) return
  let t = playhead.peek()
  if (t >= ks.at(-1)!.end - 0.05) t = ks[0].start
  if (rangeAt(ks, t) < 0) t = ks.find((r) => r.start >= t)?.start ?? ks[0].start
  playhead.value = t
  video.currentTime = t
  playing.value = true
  try {
    await video.play()
    cancelAnimationFrame(raf)
    loop()
  } catch {
    playing.value = false
  }
}

export function pause() {
  playing.value = false
  cancelAnimationFrame(raf)
  video.pause()
}

export const toggle = () => (playing.peek() ? pause() : void play())

export function seek(t: number) {
  const s = source.peek()
  if (!s) return
  const x = Math.max(0, Math.min(s.duration - 0.01, t))
  playhead.value = x
  video.currentTime = x
}

/** Steps through the finished cut, so arrow keys never land inside a pause. */
export const nudge = (d: number) => seek(timeline.peek().toSource(timeline.peek().toOutput(playhead.peek()) + d))
