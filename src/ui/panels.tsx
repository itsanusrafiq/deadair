import { signal } from '@preact/signals'
import { useRef } from 'preact/hooks'
import { parseSubtitles, splitWords, type Caption } from '../core/captions'
import type { Aspect } from '../core/project'
import { FONTS } from '../media/draw'
import { Check, Choice, Slider } from './controls'
import { Icon } from './icons'
import { seek } from './player'
import { guides } from './Preview'
import { autoLevel, change, clock, cuts, editRange, loadMusic, music, notice, playhead, project, saveLook, setCut, setFrame, setHook, setStyle, source, threshold, timeline, timeScript } from './store'

const PAGE = 300
const cutRows = signal(PAGE)
const captionRows = signal(PAGE)
/** Long lists arrive in parts, so typing stays quick. */
function More({ total, shown }: { total: number; shown: typeof cutRows }) {
  const rest = total - shown.value
  return rest > 0 ? <button class="wide" onClick={() => (shown.value += PAGE)}>Show {Math.min(rest, PAGE)} more of {rest}</button> : null
}

const PACE = {
  gentle: { minSilence: 0.9, pad: 0.2 },
  natural: { minSilence: 0.45, pad: 0.1 },
  tight: { minSilence: 0.22, pad: 0.04 },
}

export function CutPanel() {
  const c = project.value.cut
  const pace = (Object.keys(PACE) as (keyof typeof PACE)[]).find((k) => PACE[k].minSilence === c.minSilence && PACE[k].pad === c.pad)
  return (
    <>
      <Choice
        label="Pace"
        value={pace ?? 'custom'}
        options={[{ value: 'gentle', label: 'Gentle' }, { value: 'natural', label: 'Natural' }, { value: 'tight', label: 'Tight' }, ...(pace ? [] : [{ value: 'custom', label: 'Custom' }])]}
        onChange={(v) => v !== 'custom' && setCut(PACE[v as keyof typeof PACE], '')}
      />
      <Slider label="Silence level" value={threshold.value} min={-68} max={-6} step={1} show={`${threshold.value} dB`} hint="Anything quieter counts as silence. If words are being cut off, move this down." onInput={(threshold) => setCut({ threshold }, 'threshold')} />
      {c.threshold !== null && c.threshold !== autoLevel.value && <button class="link" onClick={() => setCut({ threshold: null }, '')}>Use the automatic level ({autoLevel.value} dB)</button>}
      <Slider label="Shortest pause to cut" value={c.minSilence} min={0.1} max={2} step={0.01} show={`${c.minSilence.toFixed(2)} s`} onInput={(minSilence) => setCut({ minSilence }, 'min')} />
      <Slider label="Breathing room" value={c.pad} min={0} max={0.5} step={0.01} show={`${c.pad.toFixed(2)} s`} hint="Silence left before and after each piece of speech." onInput={(pad) => setCut({ pad }, 'pad')} />
      <div class="list-head">
        <h2>{cuts.value.length} {cuts.value.length === 1 ? 'cut' : 'cuts'}</h2>
        {project.value.edits.length > 0 && <button class="link" onClick={() => change({ edits: [] })}>Clear my changes</button>}
      </div>
      {cuts.value.length ? (
        <ul class="rows">
          {cuts.value.slice(0, cutRows.value).map((r) => (
            <li key={r.start} class={playhead.value >= r.start && playhead.value < r.end ? 'here' : ''}>
              <button class="row-main" onClick={() => seek(Math.max(0, r.start - 0.8))}>
                <span>{clock(r.start, true)}</span>
                <span class="quiet-text">{(r.end - r.start).toFixed(1)} s</span>
              </button>
              <button class="small" onClick={() => editRange(r.start, r.end, true)} aria-label={`Put back the cut at ${clock(r.start, true)}`}>Put back</button>
            </li>
          ))}
        </ul>
      ) : (
        <p class="hint">No pauses found at this level. Move the silence level up, or shorten the pause length.</p>
      )}
      <More total={cuts.value.length} shown={cutRows} />
    </>
  )
}

const stale = signal(false)

export function CaptionPanel() {
  const p = project.value
  const file = useRef<HTMLInputElement>(null)
  const words = splitWords(p.script).length
  const edit = (id: string, patch: Partial<Caption>) => change({ captions: p.captions.map((c) => (c.id === id ? { ...c, ...patch } : c)) }, `cap-${id}`)
  const make = () => {
    const n = timeScript()
    stale.value = false
    notice.value = n ? `${n} captions timed to your voice.` : 'No speech was found to time the script to.'
  }
  const load = async (f: File) => {
    const captions = parseSubtitles(await f.text())
    if (captions.length) change({ captions }), (notice.value = `${captions.length} captions loaded.`)
    else notice.value = 'No captions found in that file. It should be SRT or VTT.'
  }
  return (
    <>
      <div class="field">
        <label for="script">What you said</label>
        <textarea
          id="script"
          dir="auto"
          rows={p.captions.length ? 4 : 8}
          value={p.script}
          placeholder="Paste your script here, in any language. Dead Air listens for your pauses and puts the words in the right place."
          onInput={(e) => (change({ script: e.currentTarget.value }, 'script'), (stale.value = true))}
        />
      </div>
      <Slider label="Words on screen" value={p.maxWords} min={1} max={10} step={1} show={`${p.maxWords}`} onInput={(maxWords) => (change({ maxWords }, 'words'), (stale.value = true))} />
      <button class="wide" disabled={!words} onClick={make}>{p.captions.length ? 'Time the script again' : 'Make captions'}</button>
      {p.captions.length > 0 && stale.value && words > 0 && <p class="hint">Timing again replaces changes you made in the list below.</p>}
      <button class="link" onClick={() => file.current!.click()}>Or load an SRT or VTT file made for this recording</button>
      <input ref={file} type="file" accept=".srt,.vtt,text/vtt" hidden onChange={(e) => { const f = e.currentTarget.files?.[0]; if (f) void load(f); e.currentTarget.value = '' }} />

      {p.captions.length > 0 && (
        <>
          <hr />
          <Check label="Show captions on the video" checked={p.style.show} onChange={(show) => setStyle({ show })} />
          <Choice label="Font" value={p.style.font} options={(Object.keys(FONTS) as (keyof typeof FONTS)[]).map((k) => ({ value: k, label: <span style={{ fontFamily: FONTS[k].family, fontWeight: FONTS[k].weight }}>{FONTS[k].label}</span> }))} onChange={(font) => setStyle({ font })} />
          <Choice label="Look" value={p.style.look} options={[{ value: 'outline', label: 'Outline' }, { value: 'box', label: 'Box' }, { value: 'plain', label: 'Plain' }]} onChange={(look) => setStyle({ look })} />
          <Slider label="Size" value={p.style.size} min={0.03} max={0.16} step={0.005} show={`${Math.round(p.style.size * 1000) / 10}%`} onInput={(size) => setStyle({ size }, 'size')} />
          <Slider label="Height on screen" value={1 - p.style.y} min={0.05} max={0.95} step={0.01} show={`${Math.round((1 - p.style.y) * 100)}%`} hint="You can also drag the captions on the video." onInput={(v) => setStyle({ y: 1 - v }, 'caption-y')} />
          <div class="colours">
            <label>Text<input type="color" value={p.style.color} onInput={(e) => setStyle({ color: e.currentTarget.value }, 'color')} /></label>
            <label>Spoken word<input type="color" value={p.style.accent} disabled={!p.style.highlight} onInput={(e) => setStyle({ accent: e.currentTarget.value }, 'accent')} /></label>
          </div>
          <Check label="Colour the word being said" checked={p.style.highlight} onChange={(highlight) => setStyle({ highlight })} />
          <Check label="Capital letters" checked={p.style.upper} onChange={(upper) => setStyle({ upper })} />
          <div class="list-head">
            <h2>{p.captions.length} captions</h2>
            <button class="link" onClick={() => change({ captions: [] })}>Remove all</button>
          </div>
          <ul class="rows captions">
            {p.captions.slice(0, captionRows.value).map((c) => {
              const here = playhead.value >= c.start && playhead.value < c.end
              const gone = timeline.value.toOutput(c.end) - timeline.value.toOutput(c.start) < 0.03
              return (
                <li key={c.id} class={here ? 'here' : gone ? 'gone' : ''}>
                  <button class="stamp" onClick={() => seek(c.start + 0.01)} aria-label={`Go to ${clock(c.start, true)}`}>{clock(c.start, true)}</button>
                  <input type="text" dir="auto" value={c.text} aria-label={`Caption at ${clock(c.start, true)}`} onFocus={() => seek(c.start + 0.01)} onInput={(e) => edit(c.id, { text: e.currentTarget.value })} />
                  <button class="ghost" aria-label={`Remove caption at ${clock(c.start, true)}`} onClick={() => change({ captions: p.captions.filter((x) => x.id !== c.id) })}><Icon name="close" /></button>
                  {here && (
                    <div class="nudge">
                      <button class="small" onClick={() => edit(c.id, { start: Math.min(playhead.value, c.end - 0.05) })}>Start here</button>
                      <button class="small" onClick={() => edit(c.id, { end: Math.max(playhead.value, c.start + 0.05) })}>End here</button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
          <More total={p.captions.length} shown={captionRows} />
        </>
      )}
    </>
  )
}

export function SoundPanel() {
  const p = project.value
  const m = music.value
  const file = useRef<HTMLInputElement>(null)
  return (
    <>
      <Check label="Bring my voice to a normal level" hint="Lifts quiet recordings and holds back loud peaks. You hear this in the exported video." checked={p.level} onChange={(level) => change({ level })} />
      <hr />
      <h2>Music</h2>
      {m ? (
        <>
          <div class="list-head"><span class="song">{m.name}</span><button class="link" onClick={() => void loadMusic(null)}>Remove</button></div>
          <Slider label="Music volume" value={p.music} min={0} max={1} step={0.01} show={`${Math.round(p.music * 100)}%`} hint="100% is as loud as your voice. It loops if it is short, and fades out at the end." onInput={(v) => change({ music: v }, 'music')} />
        </>
      ) : (
        <p class="hint">Plays quietly under your voice. Use music you have the right to use, or the app you post to may mute your video.</p>
      )}
      <button class="wide" onClick={() => file.current!.click()}>{m ? 'Choose another song' : 'Add music'}</button>
      <input ref={file} type="file" accept="audio/*" hidden data-music onChange={(e) => { const f = e.currentTarget.files?.[0]; if (f) void loadMusic(f); e.currentTarget.value = '' }} />
    </>
  )
}

const ASPECTS: { value: Aspect; label: string }[] = [
  { value: '9:16', label: '9:16' },
  { value: '4:5', label: '4:5' },
  { value: '1:1', label: '1:1' },
  { value: '16:9', label: '16:9' },
  { value: 'source', label: 'Original' },
]

export function FramePanel() {
  const { frame, hook } = project.value
  return (
    <>
      <Choice label="Shape" value={frame.aspect} options={ASPECTS} onChange={(aspect) => setFrame({ aspect })} />
      <p class="hint">9:16 is for TikTok, Reels and Shorts.</p>
      <Choice label="Picture" value={frame.fill ? 'fill' : 'fit'} options={[{ value: 'fill', label: 'Fill the frame' }, { value: 'fit', label: 'Show all of it' }]} onChange={(v) => setFrame({ fill: v === 'fill' })} />
      {frame.fill && (
        <>
          <Slider label="Zoom" value={frame.zoom} min={1} max={3} step={0.01} show={`${frame.zoom.toFixed(2)}×`} onInput={(zoom) => setFrame({ zoom }, 'zoom')} />
          <Slider label="Left and right" value={frame.x} min={-1} max={1} step={0.01} show={frame.x === 0 ? 'Centre' : `${Math.round(Math.abs(frame.x) * 100)}% ${frame.x < 0 ? 'left' : 'right'}`} hint="You can also drag the picture." onInput={(x) => setFrame({ x }, 'pan')} />
          <Slider label="Up and down" value={frame.y} min={-1} max={1} step={0.01} show={frame.y === 0 ? 'Centre' : `${Math.round(Math.abs(frame.y) * 100)}% ${frame.y < 0 ? 'up' : 'down'}`} onInput={(y) => setFrame({ y }, 'pan')} />
        </>
      )}
      <Slider label="Punch in on cuts" value={frame.punch} min={0} max={0.4} step={0.01} show={frame.punch ? `${Math.round(frame.punch * 100)}%` : 'Off'} hint="Every second piece is shown closer, so a jump cut looks like a camera change." onInput={(punch) => setFrame({ punch }, 'punch')} />
      <Check label="Show where app buttons sit" hint="A rough guide for 9:16. It is never in the finished video." checked={guides.value} onChange={(v) => (guides.value = v)} />
      <hr />
      <div class="field">
        <label for="hook">Opening text</label>
        <textarea id="hook" dir="auto" rows={2} maxLength={200} value={hook.text} placeholder="Why your videos lose people in 3 seconds" onInput={(e) => setHook({ text: e.currentTarget.value }, 'hook')} />
        <p class="hint">Shown at the top at the start, for people watching without sound.</p>
      </div>
      {hook.text.trim() !== '' && <Slider label="Stays for" value={hook.seconds} min={1} max={15} step={0.5} show={`${hook.seconds} s`} onInput={(seconds) => setHook({ seconds }, 'hook-s')} />}
      <hr />
      <button class="wide" onClick={saveLook}>Use this look for new videos</button>
      <p class="hint">Remembers your pace, frame and caption style in this browser.</p>
    </>
  )
}

export const fileStem = () => (source.value?.name ?? 'video').replace(/\.[^.]+$/, '')
