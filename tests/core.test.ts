import { describe, expect, it } from 'vitest'
import { alignScript, captionAt, captionsFromScript, formatSrt, onOutput, parseSubtitles, splitWords } from '../src/core/captions'
import { cleanProject, defaultProject, outputSize } from '../src/core/project'
import { formatEdl } from '../src/core/edl'
import { intersect, invert, length, normalise, rangeAt, subtract } from '../src/core/ranges'
import { applyEdits, autoCuts, autoThreshold, findSpeech, keptRanges, RATE, toDb } from '../src/core/silence'
import { VoiceBand } from '../src/media/voice'
import { Timeline } from '../src/core/timeline'

const r = (start: number, end: number) => ({ start, end })
/** Builds loudness readings from [seconds, dB] pairs. */
const levels = (...xs: [number, number][]) => xs.flatMap(([s, db]) => Array<number>(Math.round(s * RATE)).fill(db))
const base = { threshold: -40, minSilence: 0.4, pad: 0 }

describe('ranges', () => {
  it('merges overlaps and drops empties', () => expect(normalise([r(3, 5), r(1, 2), r(4, 9), r(7, 7)], 8)).toEqual([r(1, 2), r(3, 8)]))
  it('subtracts from the middle', () => expect(subtract([r(0, 10)], r(3, 4))).toEqual([r(0, 3), r(4, 10)]))
  it('inverts both ways', () => {
    expect(invert([r(0, 1), r(4, 5)], 5)).toEqual([r(1, 4)])
    expect(invert([], 5)).toEqual([r(0, 5)])
    expect(invert([r(0, 5)], 5)).toEqual([])
  })
  it('intersects', () => expect(intersect([r(0, 5), r(6, 8)], [r(4, 7)])).toEqual([r(4, 5), r(6, 7)]))
  it('finds the range at a time', () => {
    const xs = [r(0, 1), r(2, 3), r(5, 9)]
    expect([0, 1, 2.5, 4, 5, 9].map((t) => rangeAt(xs, t))).toEqual([0, -1, 1, -1, 2, -1])
  })
})

describe('silence', () => {
  it('cuts a long pause and keeps a short one', () => {
    const db = levels([1, -15], [0.2, -60], [1, -15], [1, -60], [1, -15])
    expect(autoCuts(db, 4.2, base)).toEqual([r(2.2, 3.2)])
  })
  it('cuts dead air at both ends', () => {
    expect(autoCuts(levels([1, -60], [1, -15], [1, -60]), 3, base)).toEqual([r(0, 1), r(2, 3)])
  })
  it('leaves room around speech', () => {
    const [cut] = autoCuts(levels([1, -15], [1, -60], [1, -15]), 3, { ...base, pad: 0.1 })
    expect(cut.start).toBeCloseTo(1.1)
    expect(cut.end).toBeCloseTo(1.9)
  })
  it('ignores a click inside a pause', () => {
    expect(findSpeech(levels([1, -15], [0.5, -60], [0.03, -10], [0.5, -60], [1, -15]), -40, 0.4)).toHaveLength(2)
  })
  it('does not delete a recording with no voice', () => expect(autoCuts(levels([3, -70]), 3, base)).toEqual([]))
  it('puts the automatic level between room and voice', () => {
    const t = autoThreshold(levels([5, -20], [2, -55]))
    expect(t).toBeGreaterThan(-55)
    expect(t).toBeLessThan(-30)
  })
  it.each([[-15, -30], [-28, -48], [-12, -62]])('finds the pause with voice at %i dB and room noise at %i dB', (voice, room) => {
    // Speech rises and falls, and dips between words.
    const wobble = (secs: number) => Array.from({ length: secs * RATE }, (_, i) => (i % 25 < 5 ? voice - 14 : voice - 5 + 5 * Math.sin(i / 3)))
    const noise = (secs: number) => Array.from({ length: secs * RATE }, (_, i) => room + 2 * Math.sin(i))
    const cuts = autoCuts([...wobble(4), ...noise(1.5), ...wobble(4)], 9.5, { ...base, threshold: null })
    expect(cuts).toHaveLength(1)
    expect(cuts[0].start).toBeCloseTo(4, 0)
    expect(cuts[0].end).toBeCloseTo(5.5, 0)
  })
  it('does not cut steady talking with no pauses', () => expect(autoCuts(levels([5, -20]), 5, { ...base, threshold: null })).toEqual([]))
  it('lays edits over cuts in order', () => {
    const cuts = [r(1, 2), r(4, 5)]
    expect(applyEdits(cuts, [{ ...r(1, 2), keep: true }, { ...r(7, 8), keep: false }], 10)).toEqual([r(4, 5), r(7, 8)])
    expect(applyEdits([], [{ ...r(1, 3), keep: false }, { ...r(2, 3), keep: true }], 10)).toEqual([r(1, 2)])
  })
  it('drops slivers', () => expect(keptRanges([r(0, 1), r(1.02, 2)], 3)).toEqual([r(2, 3)]))
  it('handles digital silence', () => expect(toDb(0)).toBe(-72))
})

describe('timeline', () => {
  const tl = new Timeline([r(1, 3), r(5, 6)])
  it('maps to the output', () => expect([0, 1, 2, 4, 5.5, 9].map((t) => tl.toOutput(t))).toEqual([0, 0, 1, 2, 2.5, 3]))
  it('maps back', () => expect([0, 1, 2.5, 99].map((t) => tl.toSource(t))).toEqual([1, 2, 5.5, 6]))
  it('survives an empty cut', () => {
    const e = new Timeline([])
    expect([e.duration, e.toOutput(3), e.toSource(3)]).toEqual([0, 0, 0])
  })
})

describe('captions', () => {
  it('puts the pause at the full stop, not mid-sentence', () => {
    // First stretch is a bit short for its words, so spacing alone would split in the wrong place.
    const groups = alignScript(splitWords('Hello there my friends. Today we talk about sound.'), [r(0, 1.2), r(2, 4)])
    expect(groups.map((g) => g.map((w) => w.text).join(' '))).toEqual(['Hello there my friends.', 'Today we talk about sound.'])
  })
  it('keeps every word, in order, in time', () => {
    const words = Array.from({ length: 400 }, (_, i) => `word${i}${i % 9 ? '' : '.'}`)
    const speech = Array.from({ length: 60 }, (_, i) => r(i * 3, i * 3 + 1 + (i % 5) * 0.4))
    const flat = alignScript(words, speech).flat()
    expect(flat.map((w) => w.text)).toEqual(words)
    flat.forEach((w, i) => i && expect(w.start).toBeGreaterThanOrEqual(flat[i - 1].end - 1e-6))
  })
  it('copes with fewer words than pauses', () => {
    const flat = alignScript(['one', 'two'], [r(0, 1), r(2, 3), r(4, 5), r(6, 7)]).flat()
    expect(flat.map((w) => w.text)).toEqual(['one', 'two'])
  })
  it('works for Urdu and Hindi', () => {
    expect(captionsFromScript('آج ہم بات کریں گے۔ شروع کرتے ہیں۔', [r(0, 2), r(3, 5)], { maxWords: 5, maxChars: 40 }).map((c) => c.text)).toEqual(['آج ہم بات کریں گے۔', 'شروع کرتے ہیں۔'])
    expect(splitWords('नमस्ते दोस्तों।')).toHaveLength(2)
  })
  it('respects the word limit', () => {
    for (const c of captionsFromScript('a b c d e f g h i j', [r(0, 5)], { maxWords: 3, maxChars: 99 })) expect(splitWords(c.text).length).toBeLessThanOrEqual(3)
  })
  it('leaves no word stranded on its own', () => {
    const [first] = [captionsFromScript('now try it with a video of your own', [r(0, 5)], { maxWords: 4, maxChars: 99 })]
    expect(first.map((c) => splitWords(c.text).length)).toEqual([3, 3, 3])
  })
  it('joins a word left alone by a short breath, but not across a comma', () => {
    const texts = (s: string) => captionsFromScript(s, [r(0, 0.4), r(0.7, 1)], { maxWords: 4, maxChars: 40 }).map((c) => c.text)
    expect(texts('ask not')).toEqual(['ask not'])
    expect(texts('ask, not')).toEqual(['ask,', 'not'])
  })
  it('is empty for an empty script or no speech', () => {
    expect(captionsFromScript('  ', [r(0, 2)], { maxWords: 3, maxChars: 20 })).toEqual([])
    expect(captionsFromScript('hi', [], { maxWords: 3, maxChars: 20 })).toEqual([])
  })
  it('round-trips SRT', () => {
    const srt = formatSrt([{ id: 'a', start: 0.5, end: 3661.25, text: 'Hello & bye' }])
    expect(srt).toContain('00:00:00,500 --> 01:01:01,250')
    expect(parseSubtitles(srt)[0]).toMatchObject({ start: 0.5, end: 3661.25, text: 'Hello & bye' })
  })
  it('reads WebVTT, tags, CRLF and skips junk', () => {
    expect(parseSubtitles('WEBVTT\r\n\r\n00:01.000 --> 00:02.500 align:start\r\n<b>Hi</b>\r\nthere\r\n\r\njunk\r\n').map((c) => [c.start, c.end, c.text])).toEqual([[1, 2.5, 'Hi there']])
  })
  it('moves with the cuts and disappears inside them', () => {
    const tl = new Timeline([r(0, 1), r(3, 5)])
    const out = onOutput([{ id: '1', start: 1.2, end: 2, text: 'gone' }, { id: '2', start: 3, end: 4, text: 'stays' }], tl)
    expect(out).toEqual([{ id: '2', start: 1, end: 2, text: 'stays' }])
  })
  it('finds the caption at a time', () => {
    const cs = [{ id: '1', start: 1, end: 2, text: 'a' }]
    expect([captionAt(cs, 0.5), captionAt(cs, 1)?.id, captionAt(cs, 2)]).toEqual([null, '1', null])
  })
})

it('writes a gapless EDL', () => {
  const edl = formatEdl('My clip', 'my clip.mp4', [r(1, 2), r(3, 4.5)], 30)
  expect(edl).toContain('001  AX       AA/V  C        00:00:01:00 00:00:02:00 00:00:00:00 00:00:01:00')
  expect(edl).toContain('002  AX       AA/V  C        00:00:03:00 00:00:04:15 00:00:01:00 00:00:02:15')
})

it('measures length', () => expect(length([r(0, 1), r(2, 4)])).toBe(3))

describe('saved projects', () => {
  it('survive a round trip', () => {
    const p = defaultProject()
    p.edits.push({ start: 1, end: 2, keep: true })
    p.captions.push({ id: 'a', start: 0, end: 1, text: 'hi' })
    expect(cleanProject(JSON.parse(JSON.stringify(p)))).toEqual(p)
  })
  it.each([null, 5, 'x', [], { cut: null, edits: 'no', captions: [null, { start: 3, end: 1 }], style: { font: 'evil', color: 'red' }, frame: { zoom: 1e9 } }])('repair %j', (bad) => {
    const p = cleanProject(bad)
    expect(p.style).toEqual(defaultProject().style)
    expect(p.captions).toEqual([])
    expect(p.frame.zoom).toBeLessThanOrEqual(3)
  })
  it('give encoders even sizes', () => {
    expect(outputSize('9:16', 960, 540, 1080)).toEqual({ width: 1080, height: 1920 })
    expect(outputSize('source', 853, 480, 720)).toEqual({ width: 1280, height: 720 })
    expect(outputSize('source', 333, 777, 720).height % 2).toBe(0)
  })
})

it('hears past a fan', () => {
  const level = (hz: number) => {
    const x = Float32Array.from({ length: 48000 }, (_, i) => Math.sin((2 * Math.PI * hz * i) / 48000))
    new VoiceBand(48000).run(x, x.length)
    return toDb(Math.sqrt(x.slice(24000).reduce((s, v) => s + v * v, 0) / 24000)) + 3
  }
  expect(level(60)).toBeLessThan(-30)
  expect(Math.abs(level(500))).toBeLessThan(1)
  expect(Math.abs(level(2000))).toBeLessThan(1.5)
})
