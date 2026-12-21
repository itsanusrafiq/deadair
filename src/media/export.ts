import { AudioBufferSink, AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, StreamTarget, VideoSampleSink, type VideoSample, canEncodeAudio, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec, type StreamTargetChunk } from 'mediabunny'
import type { Caption } from '../core/captions'
import { outputSize, type Project } from '../core/project'
import { rangeAt, type Range } from '../core/ranges'
import { RATE } from '../core/silence'
import { drawOverlay, drawPicture, loadFonts } from './draw'
import { musicFade, musicGain, type Music } from './music'
import { UserError, type Source } from './source'

export interface ExportJob {
  source: Source
  project: Project
  kept: Range[]
  /** Timed against the finished cut. */
  captions: Caption[]
  threshold: number
  music: Music | null
  /** Pixels on the short side. */
  short: number
  onProgress: (p: number) => void
  signal: AbortSignal
  /** When given, the file is written straight to disk. */
  writable?: WritableStream<StreamTargetChunk>
}

/** How much to turn the voice up or down so it lands at a normal level for social video. */
export function voiceGain(db: Float32Array, kept: Range[], threshold: number) {
  let sum = 0
  let n = 0
  for (const r of kept) {
    for (let i = Math.floor(r.start * RATE); i < Math.min(db.length, r.end * RATE); i++) {
      if (db[i] >= threshold) (sum += 10 ** (db[i] / 10)), n++
    }
  }
  if (!n) return 1
  const level = 10 * Math.log10(sum / n)
  return 10 ** (Math.max(-12, Math.min(18, -17 - level)) / 20)
}

/** Leaves normal levels alone and rounds off peaks instead of clipping them. */
export function limit(x: number) {
  const a = Math.abs(x)
  if (a <= 0.75) return x
  return Math.sign(x) * (0.75 + 0.23 * Math.tanh((a - 0.75) / 0.23))
}

export async function exportVideo(job: ExportJob): Promise<Blob | null> {
  const { source, project, kept, captions, signal } = job
  if (!kept.length) throw new UserError('Everything is cut, so there is nothing to export. Put a piece back first.')
  if (!('VideoEncoder' in window)) throw new UserError('This browser cannot make video files. Use a recent Chrome, Edge or Safari.')

  const size = outputSize(project.frame.aspect, source.width, source.height, job.short)
  const bitrate = Math.round(size.width * size.height * Math.min(60, source.fps) * 0.11)
  const codec = await getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { ...size, bitrate })
  if (!codec) throw new UserError(`This device cannot make a ${size.width} by ${size.height} video. Pick a smaller size.`)

  const sampleRate = source.sampleRate === 44100 ? 44100 : 48000
  const channels = Math.min(2, source.channels)
  const audioBitrate = 160_000
  if (!(await canEncodeAudio('aac', { numberOfChannels: channels, sampleRate, bitrate: audioBitrate }))) {
    // Firefox and Chrome on Linux have no AAC, and phones expect it, so bring our own.
    await import('@mediabunny/aac-encoder').then((m) => m.registerAacEncoder()).catch(() => {})
  }
  const audioCodec = await getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: channels, sampleRate, bitrate: audioBitrate })
  if (!audioCodec) throw new UserError('This browser cannot make sound files. Use a recent Chrome, Edge or Safari.')

  await loadFonts(project.style.font, project.hook.text + captions.map((c) => c.text).join(''))
  signal.throwIfAborted()

  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  const ctx = canvas.getContext('2d', { alpha: false })!
  const target = job.writable ? new StreamTarget(job.writable, { chunked: true }) : new BufferTarget()
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: job.writable ? false : 'in-memory' }), target })
  const videoOut = new CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 2 })
  const audioOut = new AudioBufferSource({ codec: audioCodec, bitrate: audioBitrate })
  output.addVideoTrack(videoOut)
  output.addAudioTrack(audioOut)

  const gain = project.level ? voiceGain(source.db, kept, job.threshold) : 1
  const total = kept.reduce((s, r) => s + r.end - r.start, 0)
  const frameGap = 1 / 60.5
  const bed = job.music && project.music > 0 ? { buffer: job.music.buffer, gain: musicGain(job.music.buffer, project.music) } : null

  try {
    await output.start()
    const pictures = new VideoSampleSink(source.video)
    const sounds = new AudioBufferSink(source.audio)
    // Pieces are laid end to end in whole audio samples, and pictures follow, so sync never drifts.
    let framesOut = 0
    for (const [i, r] of kept.entries()) {
      const frames = Math.round((r.end - r.start) * sampleRate)
      const at = framesOut / sampleRate
      const span = frames / sampleRate

      const doVideo = async () => {
        let last = -1
        let covered = 0
        const show = async (s: VideoSample, from: number, duration: number) => {
          const t = at + from
          drawPicture(ctx, (c, ...a) => s.draw(c, ...a), { ...size, sourceWidth: source.width, sourceHeight: source.height, closer: i % 2 === 1 }, project.frame)
          drawOverlay(ctx, size.width, size.height, t, captions, project)
          await videoOut.add(t, Math.max(0.001, duration))
          covered = from + duration
          job.onProgress(Math.min(0.99, t / total))
        }
        /** Freezes one picture where the recording has sound but no video, so captions keep moving. */
        const hold = async (s: VideoSample, from: number, to: number) => {
          for (let f = from; to - f > 0.001; f += 1 / 30) signal.throwIfAborted(), await show(s, f, Math.min(1 / 30, to - f))
        }
        for await (const s of pictures.samples(r.start, r.end)) {
          try {
            signal.throwIfAborted()
            const from = Math.max(0, s.timestamp - r.start)
            if (from >= span || (last >= 0 && from - last < frameGap)) continue
            if (last < 0 && from > 0.05) await hold(s, 0, from)
            last = from
            await show(s, from, Math.min(s.duration || 1 / source.fps, span - from))
          } finally {
            s.close()
          }
        }
        if (span - covered > 0.05) {
          const s = (await pictures.getSample(r.start + covered)) ?? (await pictures.getSample(await source.video.getFirstTimestamp()))
          if (s) await hold(s, covered, span).finally(() => s.close())
        }
      }
      const doAudio = () => copyAudio(sounds, r, frames, { sampleRate, channels, gain, signal }, (b, from) => {
        if (bed) addMusic(b, bed.buffer, bed.gain, at + from / sampleRate, total)
        return audioOut.add(b)
      })
      await Promise.all([doVideo(), doAudio()])
      framesOut += frames
    }
    signal.throwIfAborted()
    await output.finalize()
    job.onProgress(1)
    return target instanceof BufferTarget ? new Blob([target.buffer!], { type: 'video/mp4' }) : null
  } catch (e) {
    if (output.state !== 'finalized' && output.state !== 'canceled') await output.cancel().catch(() => {})
    throw e
  }
}

/** Lays looped music under a block of voice that starts at t in the finished video. */
function addMusic(b: AudioBuffer, music: AudioBuffer, gain: number, t: number, total: number) {
  const step = music.sampleRate / b.sampleRate
  for (let c = 0; c < b.numberOfChannels; c++) {
    const out = b.getChannelData(c)
    const src = music.getChannelData(Math.min(c, music.numberOfChannels - 1))
    const right = b.numberOfChannels === 1 && music.numberOfChannels > 1 ? music.getChannelData(1) : null
    const at = (i: number) => (right ? (src[i] + right[i]) / 2 : src[i])
    for (let i = 0; i < out.length; i++) {
      const p = (t * music.sampleRate + i * step) % src.length
      const k = Math.floor(p)
      const a = at(k)
      out[i] = limit(out[i] + (a + (at((k + 1) % src.length) - a) * (p - k)) * gain * musicFade(t + i / b.sampleRate, total))
    }
  }
}

interface AudioOptions {
  sampleRate: number
  channels: number
  gain: number
  signal: AbortSignal
}

/** One output channel. Surround sound keeps the voice in the centre, so that has to be mixed in. */
function channel(b: AudioBuffer, c: number): Float32Array {
  const main = b.getChannelData(Math.min(c, b.numberOfChannels - 1))
  if (b.numberOfChannels < 3) return main
  const out = Float32Array.from(main)
  const add = (from: number, share: number) => b.getChannelData(from).forEach((v, i) => (out[i] += v * share))
  // Four channels are left, right, and two rears. Three, five and more have a centre.
  if (b.numberOfChannels === 4) add(2 + c, 0.5)
  else {
    add(2, 0.707)
    if (b.numberOfChannels === 5) add(3 + c, 0.5)
    if (b.numberOfChannels >= 6) add(4 + c, 0.5)
  }
  return out
}

/** Copies one kept piece, sample for sample, with a 4 ms fade at each end so joins do not click. */
async function copyAudio(sink: AudioBufferSink, r: Range, frames: number, o: AudioOptions, write: (b: AudioBuffer, from: number) => Promise<void>) {
  const BLOCK = o.sampleRate >> 1
  const fade = Math.min(Math.floor(o.sampleRate * 0.004), frames >> 1)
  let block = new AudioBuffer({ length: Math.min(BLOCK, Math.max(1, frames)), numberOfChannels: o.channels, sampleRate: o.sampleRate })
  let blockStart = 0
  const flush = async () => {
    await write(block, blockStart)
    blockStart += block.length
    if (blockStart < frames) block = new AudioBuffer({ length: Math.min(BLOCK, frames - blockStart), numberOfChannels: o.channels, sampleRate: o.sampleRate })
  }
  for await (const { buffer, timestamp } of sink.buffers(r.start, r.end)) {
    o.signal.throwIfAborted()
    const offset = (timestamp - r.start) * o.sampleRate
    const step = buffer.sampleRate / o.sampleRate
    let f = Math.max(blockStart, Math.round(offset))
    const stop = Math.min(frames, Math.round(offset + buffer.length / step))
    while (f < stop) {
      while (f >= blockStart + block.length) await flush()
      const upto = Math.min(stop, blockStart + block.length)
      for (let c = 0; c < o.channels; c++) {
        const src = channel(buffer, c)
        const dst = block.getChannelData(c)
        for (let k = f; k < upto; k++) {
          const p = Math.max(0, (k - offset) * step)
          const i = Math.min(src.length - 1, Math.floor(p + 1e-6))
          const frac = step === 1 ? 0 : p - i
          const x = frac > 0 ? src[i] + (src[Math.min(src.length - 1, i + 1)] - src[i]) * frac : src[i]
          const edge = fade ? Math.min(1, (k + 1) / fade, (frames - k) / fade) : 1
          dst[k - blockStart] = limit(x * o.gain) * edge
        }
      }
      f = upto
    }
  }
  while (blockStart < frames) await flush()
}


/** One full-size still of the finished look. */
export async function makeCover(source: Source, project: Project, kept: Range[], captions: Caption[], t: number, out: number) {
  await loadFonts(project.style.font, project.hook.text + captions.map((c) => c.text).join(''))
  const size = outputSize(project.frame.aspect, source.width, source.height, 1080)
  const canvas = document.createElement('canvas')
  Object.assign(canvas, size)
  const ctx = canvas.getContext('2d', { alpha: false })!
  const sample = await new VideoSampleSink(source.video).getSample(t)
  if (!sample) throw new Error('no picture at this time')
  try {
    drawPicture(ctx, (c, ...a) => sample.draw(c, ...a), { ...size, sourceWidth: source.width, sourceHeight: source.height, closer: rangeAt(kept, t) % 2 === 1 }, project.frame)
    drawOverlay(ctx, size.width, size.height, out, captions, project)
  } finally {
    sample.close()
  }
  return new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('no image'))), 'image/png'))
}
