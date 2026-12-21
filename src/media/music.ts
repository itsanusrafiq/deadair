import { UserError } from './source'

export interface Music {
  name: string
  url: string
  /** Decoded at 48 kHz, one or two channels. */
  buffer: AudioBuffer
}

export async function openMusic(file: File): Promise<Music> {
  const ctx = new OfflineAudioContext(2, 1, 48000)
  let buffer: AudioBuffer
  try {
    buffer = await ctx.decodeAudioData(await file.arrayBuffer())
  } catch {
    throw new UserError('This music file could not be opened. Try an MP3, M4A or WAV file.')
  }
  if (buffer.duration < 0.5) throw new UserError('This music file is too short to use.')
  return { name: file.name, url: URL.createObjectURL(file), buffer }
}

/** Loudness of the music, so the volume slider means the same thing for every song. */
export function musicLevel(b: AudioBuffer) {
  let sum = 0
  let n = 0
  for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c)
    for (let i = 0; i < d.length; i += 7) (sum += d[i] * d[i]), n++
  }
  return Math.sqrt(sum / Math.max(1, n)) || 1
}

/** Volume 1 is as loud as the voice. */
export const musicGain = (b: AudioBuffer, volume: number) => Math.min(8, (volume * 10 ** (-17 / 20)) / musicLevel(b))

/** Fades in over half a second and out over the last second and a half. */
export const musicFade = (t: number, total: number) => Math.max(0, Math.min(1, t / 0.5, (total - t) / 1.5))
