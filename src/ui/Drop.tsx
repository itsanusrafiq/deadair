import { useRef, useState } from 'preact/hooks'
import { cancelOpen, openFile, opening, problem, project, source } from './store'

// Loudness of a real sentence with its pauses, drawn as tape. [bars, is it silence]
const PIECES: [number, boolean][] = [[13, false], [9, true], [18, false], [14, true], [11, false], [7, true], [16, false], [12, true], [14, false], [8, true], [20, false], [10, true], [22, false], [9, true], [17, false]]

const SAMPLE_SCRIPT =
  'Hi, this is a sample for Dead Air. When you talk to a camera, you stop to think. You breathe, and you look at your notes. That is normal. But the people watching do not wait. So this tool finds every pause, and closes it. Your words stay exactly as you said them. Now try it with a video of your own.'

function HeroTape() {
  let n = 0
  return (
    <div class="hero-tape" aria-hidden="true">
      {PIECES.map(([count, dead], i) => (
        <span key={i} class={dead ? 'dead' : 'live'} style={{ '--n': count, '--i': i }}>
          {!dead &&
            Array.from({ length: count }, (_, k) => {
              const x = n++
              const h = 22 + 70 * Math.abs(Math.sin(x * 1.7) * Math.cos(x * 0.61 + 1)) * Math.sin(((k + 0.7) / (count + 0.4)) * Math.PI) ** 0.5
              return <i key={k} style={{ height: `${h}%` }} />
            })}
        </span>
      ))}
    </div>
  )
}

export function Drop() {
  const input = useRef<HTMLInputElement>(null)
  const [sampleBusy, setSampleBusy] = useState(false)
  const o = opening.value
  const sample = async () => {
    setSampleBusy(true)
    problem.value = ''
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}sample.webm`)
      if (!res.ok) throw new Error(String(res.status))
      await openFile(new File([await res.blob()], 'sample.webm', { type: 'video/webm' }))
      // The words are ready, so making captions is one click away.
      if (source.value && !project.value.script) project.value = { ...project.value, script: SAMPLE_SCRIPT }
    } catch {
      problem.value = 'The sample could not be loaded. Check your connection, or open a video of your own.'
    } finally {
      setSampleBusy(false)
    }
  }
  return (
    <main class="landing">
      <h1>Cut the dead air out of your videos</h1>
      <HeroTape />
      <div class="start">
        {o ? (
          <div class="opening" role="status">
            <p>Listening to {o.name}</p>
            <progress value={o.progress} max={1} aria-label="Reading the recording" />
            <button class="small" onClick={cancelOpen}>Cancel</button>
          </div>
        ) : (
          <>
            <button class="primary big" onClick={() => input.current!.click()}>Open a video</button>
            <button class="big" onClick={sample} disabled={sampleBusy}>Try the sample</button>
            <p class="hint mouse-only">or drop a file anywhere on this page</p>
          </>
        )}
        <input ref={input} type="file" accept="video/*,.mkv,.mov,.mp4,.webm,.m4v" hidden onChange={(e) => { const f = e.currentTarget.files?.[0]; if (f) void openFile(f); e.currentTarget.value = '' }} />
        {problem.value && <p class="error" role="alert">{problem.value}</p>}
      </div>
      <div class="facts">
        <p><b>Pauses go, words stay.</b> Dead Air finds where you stopped talking and closes the gaps. You can put any piece back.</p>
        <p><b>Captions from your script.</b> Paste what you said and it lands on your voice, in English, Urdu, Hindi and more.</p>
        <p><b>Ready to post.</b> Reframe to 9:16, add opening text, and export with no watermark.</p>
        <p><b>Your video stays with you.</b> All the work happens in this browser. Nothing is uploaded and there is no account.</p>
      </div>
    </main>
  )
}
