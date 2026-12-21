import { ALL_FORMATS, AudioSampleSink, BlobSource, Input, type InputAudioTrack, type InputVideoTrack } from 'mediabunny'
import { RATE, toDb } from '../core/silence'
import { VoiceBand } from './voice'

export interface Source {
  file: File
  name: string
  input: Input
  video: InputVideoTrack
  audio: InputAudioTrack
  duration: number
  width: number
  height: number
  fps: number
  sampleRate: number
  channels: number
  /** Loudness in dB, RATE readings per second. */
  db: Float32Array
}

/** Problems the person can act on. The message is shown as is. */
export class UserError extends Error {}

export async function openSource(file: File, onProgress: (p: number) => void, signal: AbortSignal): Promise<Source> {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) })
  try {
    const readable = await input.canRead().catch(() => false)
    if (!readable) throw new UserError('This file is not a video Dead Air can read. Try an MP4, MOV, WebM or MKV file.')
    const video = await input.getPrimaryVideoTrack()
    const audio = await input.getPrimaryAudioTrack()
    if (!video) throw new UserError('There is no picture in this file. Dead Air needs a video with sound.')
    if (!audio) throw new UserError('This video has no sound, so there are no pauses to find.')
    if (!(await video.canDecode())) throw new UserError(`This browser cannot open ${(await video.getCodec())?.toUpperCase() ?? 'this type of'} video. Try Chrome or Edge, or set your phone camera to "Most compatible" and record again.`)
    if (!(await audio.canDecode())) throw new UserError(`This browser cannot read the ${(await audio.getCodec())?.toUpperCase() ?? ''} sound in this file. Try Chrome or Edge.`)

    const duration = Math.max(await video.computeDuration(), await audio.computeDuration())
    const stats = await video.computePacketStats(120)
    const db = await measure(audio, duration, onProgress, signal)
    return {
      file,
      name: file.name,
      input,
      video,
      audio,
      duration,
      width: await video.getDisplayWidth(),
      height: await video.getDisplayHeight(),
      fps: Math.min(120, Math.max(1, stats.averagePacketRate || 30)),
      sampleRate: await audio.getSampleRate(),
      channels: await audio.getNumberOfChannels(),
      db,
    }
  } catch (e) {
    input.dispose()
    throw e
  }
}

/** Reads the sound once, keeping only loudness, so an hour-long file stays small in memory. */
async function measure(track: InputAudioTrack, duration: number, onProgress: (p: number) => void, signal: AbortSignal) {
  const bins = Math.max(1, Math.ceil(duration * RATE))
  const sum = new Float64Array(bins)
  const n = new Uint32Array(bins)
  let buf = new Float32Array(0)
  let shown = 0
  const bands: VoiceBand[] = []
  for await (const sample of new AudioSampleSink(track).samples()) {
    try {
      signal.throwIfAborted()
      const frames = sample.numberOfFrames
      if (buf.length < frames) buf = new Float32Array(frames)
      for (let c = 0; c < sample.numberOfChannels; c++) {
        sample.copyTo(buf, { planeIndex: c, format: 'f32-planar' })
        ;(bands[c] ??= new VoiceBand(sample.sampleRate)).run(buf, frames)
        for (let i = 0; i < frames; i++) {
          const bin = Math.floor((sample.timestamp + i / sample.sampleRate) * RATE)
          if (bin >= 0 && bin < bins) (sum[bin] += buf[i] * buf[i]), n[bin]++
        }
      }
      const p = sample.timestamp / duration
      if (p - shown > 0.01) onProgress((shown = p))
    } finally {
      sample.close()
    }
  }
  return Float32Array.from(sum, (s, i) => toDb(n[i] ? Math.sqrt(s / n[i]) : 0))
}
