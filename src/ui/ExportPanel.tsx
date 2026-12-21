import { signal } from '@preact/signals'
import type { StreamTargetChunk } from 'mediabunny'
import { formatSrt } from '../core/captions'
import { formatEdl } from '../core/edl'
import { outputSize } from '../core/project'
import { exportVideo, makeCover } from '../media/export'
import { UserError } from '../media/source'
import { Check, Choice } from './controls'
import { fileStem } from './panels'
import { pause } from './player'
import { captionsOut, change, clock, cuts, kept, notice, playhead, project, source, threshold, timeline } from './store'

type Job = { progress: number; began: number; stop: AbortController }
export const job = signal<Job | null>(null)
const result = signal<{ url: string; name: string; blob: Blob } | { saved: string } | null>(null)
const failure = signal('')
const short = signal(1080)

export function clearResult() {
  const r = result.value
  if (r && 'url' in r) URL.revokeObjectURL(r.url)
  result.value = null
  failure.value = ''
}

const saveText = (name: string, text: string) => void saveBlob(name, new Blob([text], { type: 'text/plain;charset=utf-8' }))
type Host = { use(name: 'downloads'): Promise<{ save(f: { filename: string; data: Blob }): Promise<unknown> } | null> }
/** Set when the app is shown inside claude.ai, where ordinary downloads are blocked. */
const host = (window as unknown as { claude?: Host }).claude

async function saveBlob(name: string, blob: Blob) {
  if (host) {
    try {
      const d = await host.use('downloads')
      if (!d) throw new Error('downloads unavailable')
      // That page only allows some file types, and a cut list is plain text anyway.
      const text = /\.(srt|edl)$/.test(name)
      await d.save({ filename: text ? `${name}.txt` : name, data: blob })
      if (text) notice.value = `Remove ".txt" from the end of the file name before you use it.`
    } catch (e) {
      console.warn(e)
      notice.value = 'The file was not saved. Try again and allow the download.'
    }
    return
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

const asFile = (b: Blob, name: string) => new File([b], name, { type: b.type })
/** On phones this opens the share sheet, which is how a video gets into Photos, TikTok or Instagram. */
const canShare = (b: Blob, name: string) => matchMedia('(pointer: coarse)').matches && !!navigator.canShare?.({ files: [asFile(b, name)] })

async function saveCover() {
  const s = source.value!
  try {
    const blob = await makeCover(s, project.value, kept.value, captionsOut.value, playhead.value, timeline.value.toOutput(playhead.value))
    await saveBlob(`${fileStem()} cover.png`, blob)
  } catch (e) {
    console.error(e)
    failure.value = 'The cover picture could not be made. Move to another moment and try again.'
  }
}

type Picker = (o: object) => Promise<{ name: string; createWritable(): Promise<WritableStream<StreamTargetChunk>> }>

async function start() {
  const s = source.value
  if (!s || job.value) return
  pause()
  clearResult()
  const name = `${fileStem()} (dead air cut).mp4`
  let writable: WritableStream<StreamTargetChunk> | undefined
  let saved = ''
  // Long videos are written straight to disk where the browser allows it, instead of filling memory.
  const picker = (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker
  if (picker && !host && timeline.value.duration > 480) {
    try {
      const h = await picker({ suggestedName: name, types: [{ description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } }] })
      writable = await h.createWritable()
      saved = h.name
    } catch (e) {
      if ((e as Error).name === 'AbortError') return
    }
  }
  const stop = new AbortController()
  job.value = { progress: 0, began: performance.now(), stop }
  try {
    const blob = await exportVideo({
      source: s,
      project: project.value,
      kept: kept.value,
      captions: captionsOut.value,
      threshold: threshold.value,
      short: short.value,
      signal: stop.signal,
      writable,
      onProgress: (progress) => job.value && (job.value = { ...job.value, progress }),
    })
    result.value = blob ? { url: URL.createObjectURL(blob), name, blob } : { saved }
  } catch (e) {
    if (!stop.signal.aborted) {
      console.error(e)
      failure.value = e instanceof UserError ? e.message : 'The export stopped before it finished. Try 720p, or close other tabs and export again.'
    }
  } finally {
    job.value = null
  }
}

const left = (j: Job) => {
  const spent = (performance.now() - j.began) / 1000
  return j.progress > 0.04 && spent > 2 ? `About ${clock((spent / j.progress) * (1 - j.progress))} left` : 'Starting'
}

export function ExportPanel() {
  const s = source.value!
  const p = project.value
  const j = job.value
  const r = result.value
  const size = (n: number) => {
    const o = outputSize(p.frame.aspect, s.width, s.height, n)
    return `${o.width} × ${o.height}`
  }
  if (j) {
    return (
      <div class="working">
        <h2>Making your video</h2>
        <progress value={j.progress} max={1} aria-label="Export progress" />
        <p>{Math.round(j.progress * 100)}%. {left(j)}</p>
        <p class="hint">Keep this tab open and in front. Browsers slow down hidden tabs.</p>
        <button class="wide" onClick={() => j.stop.abort()}>Stop</button>
      </div>
    )
  }
  return (
    <>
      {r && 'url' in r && (
        <div class="done">
          <h2>Your video is ready</h2>
          <video src={r.url} controls playsInline />
          {canShare(r.blob, r.name) && <button class="wide" onClick={() => void navigator.share({ files: [asFile(r.blob, r.name)] }).catch(() => {})}>Share to an app</button>}
          <button class="primary wide" onClick={() => void saveBlob(r.name, r.blob)}>Save video ({(r.blob.size / 1e6).toFixed(1)} MB)</button>
        </div>
      )}
      {r && 'saved' in r && <div class="done"><h2>Your video is ready</h2><p>Saved as {r.saved}.</p></div>}
      {failure.value && <p class="error" role="alert">{failure.value}</p>}
      <Choice label="Quality" value={String(short.value)} options={[{ value: '1080', label: '1080p' }, { value: '720', label: '720p' }]} onChange={(v) => (short.value = +v)} />
      <p class="hint">MP4, {size(short.value)}, {clock(timeline.value.duration)} long. No watermark.</p>
      <Check label="Bring my voice to a normal level" hint="Lifts quiet recordings and holds back loud peaks." checked={p.level} onChange={(level) => change({ level })} />
      <button class="primary wide" onClick={start} disabled={!kept.value.length}>{r ? 'Export again' : 'Export video'}</button>
      <hr />
      <h2>Other files</h2>
      <button class="wide" onClick={() => void saveCover()}>Save cover picture (PNG)</button>
      <p class="hint">The moment at the playhead, in full quality, with its text.</p>
      <button class="wide" disabled={!captionsOut.value.length} onClick={() => saveText(`${fileStem()}.srt`, formatSrt(captionsOut.value))}>Save captions (SRT)</button>
      <p class="hint">Upload these to YouTube so people can turn captions on. {captionsOut.value.length ? '' : 'Make captions first.'}</p>
      <button class="wide" disabled={!cuts.value.length} onClick={() => saveText(`${fileStem()}.edl`, formatEdl(fileStem(), s.name, kept.value, s.fps))}>Save cut list (EDL)</button>
      <p class="hint">Opens in DaVinci Resolve or Premiere Pro with the original recording, so you can finish the edit there.</p>
    </>
  )
}
