import { signal } from '@preact/signals'
import { useEffect, useRef, useState } from 'preact/hooks'
import { rangeAt } from '../core/ranges'
import { Drop } from './Drop'
import { clearResult, ExportPanel, job } from './ExportPanel'
import { Icon } from './icons'
import { CaptionPanel, CutPanel, FramePanel, SoundPanel } from './panels'
import { nudge, pause, seek, toggle } from './player'
import { Preview } from './Preview'
import { canRedo, canUndo, clock, closeFile, cuts, editRange, loadMusic, mark, markHere, notice, openFile, opening, playhead, problem, redo, selection, source, timeline, undo } from './store'
import { Tape } from './Tape'

const TABS = { cuts: 'Cuts', captions: 'Captions', frame: 'Frame', sound: 'Sound', export: 'Export' }
type Tab = keyof typeof TABS
const tab = signal<Tab>('cuts')

function jumpCut(dir: 1 | -1) {
  const t = playhead.value
  const c = dir > 0 ? cuts.value.find((x) => x.start > t + 0.01) : cuts.value.findLast((x) => x.start < t - 0.01)
  if (c) seek(c.start), (selection.value = { ...c })
}

function onKey(e: KeyboardEvent) {
  if (!source.value || job.value) return
  const el = e.target as HTMLElement
  if (el.closest('dialog')) return
  const typing = el.matches('textarea, input[type=text]')
  const mod = e.ctrlKey || e.metaKey
  const k = e.key.toLowerCase()
  if (mod && k === 'z' && !typing) return e.preventDefault(), e.shiftKey ? redo() : undo()
  if (mod && k === 'y' && !typing) return e.preventDefault(), redo()
  if (typing || mod || e.altKey) return
  if (k === ' ' && !el.matches('button, a, input, summary')) return e.preventDefault(), toggle()
  if (el.matches('input, [role=tab]') && k.startsWith('arrow')) return
  if (k === 'k') toggle()
  else if (k === 'arrowleft') e.preventDefault(), nudge(e.shiftKey ? -0.1 : -1)
  else if (k === 'arrowright') e.preventDefault(), nudge(e.shiftKey ? 0.1 : 1)
  else if (k === ']') jumpCut(1)
  else if (k === '[') jumpCut(-1)
  else if (k === 's') markHere()
  else if (k === 'escape') (selection.value = null), (mark.value = null)
  else if (k === 'x' || k === 'delete' || k === 'backspace') {
    const s = selection.value
    if (s) editRange(s.start, s.end, false), (selection.value = null)
  } else if (k === 'b') {
    const s = selection.value ?? cuts.value[rangeAt(cuts.value, playhead.value)]
    if (s) editRange(s.start, s.end, true), (selection.value = null)
  }
}

const KEYS: [string, string][] = [
  ['Space', 'Play or pause'],
  ['← →', 'Move one second'],
  ['Shift ← →', 'Move a tenth of a second'],
  ['[ ]', 'Previous or next cut'],
  ['S', 'Start a selection, then finish it'],
  ['X', 'Cut the selection'],
  ['B', 'Put the selected cut back'],
  ['Ctrl Z', 'Undo'],
  ['Ctrl Shift Z', 'Redo'],
  ['Ctrl scroll', 'Zoom the tape'],
]

function Tabs() {
  const ids = Object.keys(TABS) as Tab[]
  const arrow = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!d) return
    e.preventDefault()
    tab.value = ids[(ids.indexOf(tab.value) + d + ids.length) % ids.length]
    document.getElementById(`tab-${tab.value}`)?.focus()
  }
  return (
    <aside class="panel">
      <div class="tabs" role="tablist" onKeyDown={arrow}>
        {ids.map((id) => (
          <button key={id} id={`tab-${id}`} role="tab" aria-selected={tab.value === id} aria-controls="panel" tabIndex={tab.value === id ? 0 : -1} onClick={() => (tab.value = id)}>{TABS[id]}</button>
        ))}
      </div>
      <div id="panel" class="panel-body" role="tabpanel" aria-labelledby={`tab-${tab.value}`} key={tab.value}>
        {tab.value === 'cuts' && <CutPanel />}
        {tab.value === 'captions' && <CaptionPanel />}
        {tab.value === 'frame' && <FramePanel />}
        {tab.value === 'sound' && <SoundPanel />}
        {tab.value === 'export' && <ExportPanel />}
      </div>
    </aside>
  )
}

function Editor() {
  const s = source.value!
  const keys = useRef<HTMLDialogElement>(null)
  // From the rounded times on screen, so the sum always adds up.
  const saved = Math.round(s.duration) - Math.round(timeline.value.duration)
  return (
    <div class="editor">
      <header>
        <button class="brand" onClick={() => { pause(); clearResult(); closeFile() }} title="Close this video"><Logo />Dead Air</button>
        <h1 class="file" title={s.name}>{s.name}</h1>
        <p class="sum"><span>{clock(s.duration)}</span> is now <b>{clock(timeline.value.duration)}</b>{saved > 0 && <span class="saved">{clock(saved)} of dead air gone</span>}</p>
        <button class="ghost" onClick={undo} disabled={!canUndo.value} aria-label="Undo"><Icon name="undo" /></button>
        <button class="ghost" onClick={redo} disabled={!canRedo.value} aria-label="Redo"><Icon name="redo" /></button>
        <button class="ghost keys-button" onClick={() => keys.current!.showModal()} aria-label="Keyboard shortcuts"><Icon name="keys" /></button>
        <button class="primary" onClick={() => (tab.value = 'export')}>Export</button>
      </header>
      <Preview />
      <Tape />
      <Tabs />
      {job.value && <div class="lock" />}
      <dialog ref={keys} onClick={(e) => e.target === keys.current && keys.current!.close()}>
        <h2>Keyboard shortcuts</h2>
        <dl>{KEYS.map(([k, what]) => <div key={k}><dt>{k}</dt><dd>{what}</dd></div>)}</dl>
        <button class="wide" onClick={() => keys.current!.close()}>Close</button>
      </dialog>
    </div>
  )
}

export function Logo() {
  return (
    <svg class="mark" viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="#3b2620" />
      <path d="M5 13v6M8.5 9v14M12 12v8M20 11v10M23.5 7v18M27 13v6" stroke="#f0dccb" stroke-width="2" stroke-linecap="round" />
      <path d="M14.4 32 18.4 0" stroke="#e0263c" stroke-width="2.4" />
    </svg>
  )
}

export function App() {
  const [over, setOver] = useState(false)
  useEffect(() => {
    const drop = (e: DragEvent) => {
      e.preventDefault()
      setOver(false)
      const f = e.dataTransfer?.files[0]
      if (!f || job.value) return
      if (source.value && f.type.startsWith('audio/')) return (tab.value = 'sound'), void loadMusic(f)
      pause()
      clearResult()
      void openFile(f)
    }
    const drag = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      setOver(true)
    }
    const leave = (e: DragEvent) => !e.relatedTarget && setOver(false)
    const warn = (e: BeforeUnloadEvent) => job.value && e.preventDefault()
    addEventListener('keydown', onKey)
    addEventListener('drop', drop)
    addEventListener('dragover', drag)
    addEventListener('dragleave', leave)
    addEventListener('beforeunload', warn)
    return () => {
      removeEventListener('keydown', onKey)
      removeEventListener('drop', drop)
      removeEventListener('dragover', drag)
      removeEventListener('dragleave', leave)
      removeEventListener('beforeunload', warn)
    }
  }, [])
  const o = opening.value
  const text = notice.value || (source.value && (o ? `Listening to ${o.name}, ${Math.round(o.progress * 100)}%` : problem.value))
  useEffect(() => {
    if (!text) return
    const t = setTimeout(() => ((notice.value = ''), source.value && (problem.value = '')), 5000)
    return () => clearTimeout(t)
  }, [text])
  return (
    <>
      {source.value ? <Editor key={source.value.name} /> : <><header class="top"><Logo />Dead Air</header><Drop /></>}
      <div class="toast" role="status">{text && <p>{text}</p>}</div>
      {over && <div class="drop-over"><p>Drop to open</p></div>}
    </>
  )
}
