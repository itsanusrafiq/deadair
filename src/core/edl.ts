import type { Range } from './ranges'

const timecode = (frames: number, fps: number) => {
  const p = (n: number) => String(n).padStart(2, '0')
  const s = Math.floor(frames / fps)
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(frames % fps)}`
}

/** CMX 3600 cut list, which Resolve, Premiere and Final Cut (via converters) can open. */
export function formatEdl(title: string, fileName: string, kept: Range[], frameRate: number) {
  const fps = Math.max(1, Math.round(frameRate))
  // Real seconds to frame count at the true rate, then written in whole-rate timecode.
  const f = (t: number) => Math.round(t * frameRate)
  let at = 0
  const lines = [`TITLE: ${title.replace(/[^\x20-\x7e]/g, '_').slice(0, 60)}`, 'FCM: NON-DROP FRAME', '']
  let n = 0
  for (const r of kept) {
    const len = f(r.end) - f(r.start)
    if (len < 1) continue
    n++
    lines.push(
      `${String(n).padStart(3, '0')}  AX       AA/V  C        ${timecode(f(r.start), fps)} ${timecode(f(r.end), fps)} ${timecode(at, fps)} ${timecode(at + len, fps)}`,
      `* FROM CLIP NAME: ${fileName}`,
      '',
    )
    at += len
  }
  return lines.join('\n')
}
