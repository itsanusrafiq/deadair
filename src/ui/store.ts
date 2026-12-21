import { batch, computed, effect, signal } from '@preact/signals'
import { captionsFromScript, onOutput } from '../core/captions'
import { cleanProject, defaultProject, type Project } from '../core/project'
import { intersect } from '../core/ranges'
import { applyEdits, autoCuts, autoThreshold, findSpeech, keptRanges } from '../core/silence'
import { Timeline } from '../core/timeline'
import { openMusic, type Music } from '../media/music'
import { openSource, UserError, type Source } from '../media/source'

export const source = signal<Source | null>(null)
export const videoUrl = signal('')
export const project = signal<Project>(defaultProject())
export const opening = signal<{ name: string; progress: number } | null>(null)
export const problem = signal('')
export const notice = signal('')

/** Chosen for this visit only. Browsers do not let a page reopen a file by itself. */
export const music = signal<Music | null>(null)
export async function loadMusic(file: File | null) {
  try {
    const next = file && (await openMusic(file))
    if (music.value) URL.revokeObjectURL(music.value.url)
    music.value = next
  } catch (e) {
    notice.value = (e as Error).message
  }
}

/** Playhead, in original time. */
export const playhead = signal(0)
export const playing = signal(false)
export const selection = signal<{ start: number; end: number } | null>(null)

export const autoLevel = computed(() => (source.value ? autoThreshold(source.value.db) : -40))
export const threshold = computed(() => project.value.cut.threshold ?? autoLevel.value)
const cutSettings = computed(() => project.value.cut)
const edits = computed(() => project.value.edits)
const rawCaptions = computed(() => project.value.captions)

export const cuts = computed(() => {
  const s = source.value
  return s ? applyEdits(autoCuts(s.db, s.duration, cutSettings.value), edits.value, s.duration) : []
})
export const kept = computed(() => (source.value ? keptRanges(cuts.value, source.value.duration) : []))
export const timeline = computed(() => new Timeline(kept.value))
export const captionsOut = computed(() => onOutput(rawCaptions.value, timeline.value))

// Undo. Quick repeats of the same control, such as dragging a slider, count as one step.
const past = signal<Project[]>([])
const future = signal<Project[]>([])
export const canUndo = computed(() => past.value.length > 0)
export const canRedo = computed(() => future.value.length > 0)
let lastKey = ''
let lastTime = 0

export function change(patch: Partial<Project>, key = '') {
  const now = Date.now()
  const same = key && key === lastKey && now - lastTime < 900
  lastKey = key
  lastTime = now
  batch(() => {
    if (!same) past.value = [...past.value.slice(-99), project.value]
    future.value = []
    project.value = { ...project.value, ...patch }
  })
}

function step(from: typeof past, to: typeof past) {
  const p = from.value.at(-1)
  if (!p) return
  lastKey = ''
  batch(() => {
    to.value = [...to.value, project.value]
    from.value = from.value.slice(0, -1)
    project.value = p
  })
}
export const undo = () => step(past, future)
export const redo = () => step(future, past)

export const setCut = (c: Partial<Project['cut']>, key: string) => change({ cut: { ...project.value.cut, ...c } }, key)
export const setStyle = (c: Partial<Project['style']>, key = '') => change({ style: { ...project.value.style, ...c } }, key)
export const setFrame = (c: Partial<Project['frame']>, key = '') => change({ frame: { ...project.value.frame, ...c } }, key)
export const setHook = (c: Partial<Project['hook']>, key = '') => change({ hook: { ...project.value.hook, ...c } }, key)

export function editRange(start: number, end: number, keep: boolean) {
  if (end - start > 0.01) change({ edits: [...project.value.edits, { start, end, keep }] })
}

/** Where a selection was started from the playhead. Works without dragging, so it suits touch and keyboard. */
export const mark = signal<number | null>(null)
export function markHere() {
  const t = playhead.value
  if (mark.value === null) {
    selection.value = null
    mark.value = t
    return
  }
  const [start, end] = [mark.value, t].sort((a, b) => a - b)
  mark.value = null
  if (end - start > 0.02) selection.value = { start, end }
}

/** Turns one part of a long recording into its own clip. */
export function keepOnly(start: number, end: number) {
  const s = source.value
  if (!s || end - start < 0.1) return
  change({ edits: [...project.value.edits, { start: 0, end: start, keep: false }, { start: end, end: s.duration, keep: false }].filter((e) => e.end > e.start) })
  playhead.value = kept.value[0]?.start ?? start
}

const LOOK = 'deadair:look'
/** Remembers pace, frame and caption style for every new video. */
export function saveLook() {
  const { cut, style, frame, maxWords, level } = project.value
  try {
    // The silence level belongs to one recording, so it is not carried over.
    localStorage.setItem(LOOK, JSON.stringify({ cut: { ...cut, threshold: null }, style, frame, maxWords, level }))
    notice.value = 'New videos will start with this look.'
  } catch {
    notice.value = 'This browser is blocking storage, so the look was not saved.'
  }
}
function startingProject() {
  try {
    return cleanProject(JSON.parse(localStorage.getItem(LOOK) ?? '{}'))
  } catch {
    return defaultProject()
  }
}

/** Moves one edge of a cut. While dragging, only the final position is stored. */
export function moveEdge(cut: { start: number; end: number }, side: 'start' | 'end', to: number, baseEdits: Project['edits']) {
  const next = [...baseEdits]
  if (side === 'start') next.push(to < cut.start ? { start: to, end: cut.start, keep: false } : { start: cut.start, end: Math.min(to, cut.end), keep: true })
  else next.push(to > cut.end ? { start: cut.end, end: to, keep: false } : { start: Math.max(to, cut.start), end: cut.end, keep: true })
  change({ edits: next.filter((e) => e.end > e.start) }, `edge-${side}-${cut[side]}`)
}

/** Voice that is still in the cut. Outtakes you removed are not in the script either. */
export function speechForScript() {
  const s = source.value
  return s ? intersect(findSpeech(s.db, threshold.value, 0.25), kept.value) : []
}

export function timeScript() {
  const p = project.value
  const captions = captionsFromScript(p.script, speechForScript(), { maxWords: p.maxWords, maxChars: Math.max(14, p.maxWords * 8) })
  change({ captions })
  return captions.length
}

const saveKey = (f: { name: string; size: number }) => `deadair:${f.name}:${f.size}`
const INDEX = 'deadair:index'

function save(key: string, p: Project) {
  try {
    const index = (JSON.parse(localStorage.getItem(INDEX) ?? '[]') as string[]).filter((k) => k !== key)
    index.unshift(key)
    for (const old of index.splice(12)) localStorage.removeItem(old)
    localStorage.setItem(INDEX, JSON.stringify(index))
    localStorage.setItem(key, JSON.stringify(p))
  } catch {
    // Private windows and full storage only cost the autosave, not the edit.
  }
}

let timer = 0
effect(() => {
  const s = source.value
  const p = project.value
  if (!s || !past.value.length) return
  clearTimeout(timer)
  timer = window.setTimeout(() => save(saveKey(s.file), p), 400)
})

let opener: AbortController | null = null

export async function openFile(file: File) {
  opener?.abort()
  const mine = (opener = new AbortController())
  problem.value = ''
  opening.value = { name: file.name, progress: 0 }
  try {
    const s = await openSource(file, (progress) => mine === opener && (opening.value = { name: file.name, progress }), mine.signal)
    if (mine !== opener) return s.input.dispose()
    let saved: Project | null = null
    try {
      const raw = localStorage.getItem(saveKey(file))
      if (raw) saved = cleanProject(JSON.parse(raw))
    } catch {
      saved = null
    }
    batch(() => {
      closeFile()
      videoUrl.value = URL.createObjectURL(file)
      project.value = saved ?? startingProject()
      source.value = s
      playhead.value = kept.value[0]?.start ?? 0
      if (saved) notice.value = 'Your last edit of this file is back.'
    })
  } catch (e) {
    if (mine !== opener || (e as Error).name === 'AbortError') return
    if (!(e instanceof UserError)) console.error(e)
    problem.value = e instanceof UserError ? e.message : 'This file could not be opened. It may be damaged or still copying.'
  } finally {
    if (mine === opener) opening.value = null
  }
}

export function cancelOpen() {
  opener?.abort()
  opener = null
  opening.value = null
}

export function closeFile() {
  if (videoUrl.value) URL.revokeObjectURL(videoUrl.value)
  source.value?.input.dispose()
  batch(() => {
    source.value = null
    videoUrl.value = ''
    playing.value = false
    selection.value = null
    mark.value = null
    past.value = []
    future.value = []
    lastKey = ''
  })
}

export function clock(t: number, tenths = false) {
  const x = Math.max(0, tenths ? Math.round(t * 10) / 10 : Math.round(t))
  const h = Math.floor(x / 3600)
  const m = Math.floor(x / 60) % 60
  const s = x % 60
  const ss = tenths ? s.toFixed(1).padStart(4, '0') : String(s).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}
