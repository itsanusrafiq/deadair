// Builds public/sample.webm: a synthetic voice with real pauses and a drawn presenter.
// Needs pico2wave, ffmpeg and Playwright's Chromium. Usage: node scripts/sample.mjs <work folder>
import { execFileSync as run } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
const { chromium } = createRequire(import.meta.url)('playwright')

const W = path.resolve(process.argv[2])
const lines = [
  ['Hi, this is a sample for Dead Air.', 1.5],
  ['When you talk to a camera, you stop to think.', 1.9],
  ['You breathe, and you look at your notes.', 0.3],
  ['That is normal.', 2.4],
  ['But the people watching do not wait.', 1.3],
  ['So this tool finds every pause, and closes it.', 2.1],
  ['Your words stay exactly as you said them.', 1.6],
  ['Now try it with a video of your own.', 1.0],
]
const inputs = []
lines.forEach(([text], i) => {
  run('pico2wave', ['-l', 'en-GB', '-w', `${W}/${i}.wav`, text])
  inputs.push('-i', `${W}/${i}.wav`)
})
const trim = 'silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse'
const chain = lines.map(([, gap], i) => `[${i}]aresample=48000,${trim},apad=pad_dur=${gap}[a${i}]`).join(';')
run('ffmpeg', ['-y', '-v', 'error', ...inputs, '-f', 'lavfi', '-i', 'anoisesrc=color=brown:amplitude=0.012:r=48000', '-filter_complex',
  `${chain};${lines.map((_, i) => `[a${i}]`).join('')}concat=n=${lines.length}:v=0:a=1,volume=0.45,adelay=900[v];[v][${lines.length}]amix=inputs=2:duration=first:normalize=0[o]`, '-map', '[o]', '-ac', '1', `${W}/voice.wav`])

const wav = readFileSync(`${W}/voice.wav`)
const pcm = new Int16Array(wav.buffer, wav.byteOffset + wav.indexOf('data') + 8, (wav.length - wav.indexOf('data') - 8) >> 1)
const FPS = 24
const mouth = []
for (let f = 0; f * 2000 < pcm.length; f++) {
  let s = 0
  for (let i = f * 2000; i < Math.min(pcm.length, (f + 1) * 2000); i++) s += (pcm[i] / 32768) ** 2
  mouth.push(Math.min(1, Math.sqrt(s / 2000) * 9))
}

const b = await chromium.launch()
const page = await b.newPage({ viewport: { width: 960, height: 540 } })
await page.setContent('<style>body{margin:0}</style><canvas id=c width=960 height=540></canvas>')
await page.evaluate(() => {
  const g = document.getElementById('c').getContext('2d')
  const oval = (x, y, a, b, f) => ((g.fillStyle = f), g.beginPath(), g.ellipse(x, y, a, b, 0, 0, 7), g.fill())
  window.frame = (m, t) => {
    g.fillStyle = '#3f7f78'; g.fillRect(0, 0, 960, 540)
    g.fillStyle = '#36716b'; g.fillRect(0, 400, 960, 140)
    // shelf, plant and lamp
    g.fillStyle = '#7a4a2b'; g.fillRect(60, 190, 220, 12)
    ;[['#e8b33a', 74, 80], ['#d6503f', 102, 96], ['#f1e6d2', 128, 70], ['#2e4a63', 156, 88]].forEach(([c, x, h]) => ((g.fillStyle = c), g.fillRect(x, 190 - h, 22, h)))
    g.fillStyle = '#d6503f'; g.fillRect(224, 158, 36, 32)
    for (let i = -2; i < 3; i++) { g.save(); g.translate(242, 158); g.rotate(i * 0.42); oval(0, -32, 9, 34, '#9ccf6b'); g.restore() }
    oval(800, 150, 120, 120, '#4f938b'); oval(800, 150, 52, 52, '#ffe08a')
    const nod = Math.sin(t * 1.3) * 5 + m * 5
    // shoulders, neck, head
    g.fillStyle = '#e8b33a'; g.beginPath(); g.roundRect(330, 400 + nod * 0.3, 300, 220, 90); g.fill()
    g.fillStyle = '#a86a45'; g.fillRect(448, 340 + nod * 0.6, 64, 84)
    oval(480, 262 + nod, 108, 120, '#1f1a26'); oval(480, 280 + nod, 88, 104, '#b97a52')
    g.fillStyle = '#1f1a26'; g.beginPath(); g.ellipse(480, 212 + nod, 92, 44, 0, Math.PI, 0); g.fill()
    const blink = t % 3.7 < 0.13 ? 1 : 9
    oval(446, 272 + nod, 9, blink, '#1f1a26'); oval(514, 272 + nod, 9, blink, '#1f1a26')
    g.strokeStyle = '#1f1a26'; g.lineWidth = 6; g.lineCap = 'round'
    for (const x of [446, 514]) { g.beginPath(); g.moveTo(x - 14, 248 + nod - m * 5); g.lineTo(x + 14, 248 + nod - m * 5); g.stroke() }
    oval(480, 334 + nod, 25 - m * 5, 3 + m * 19, '#5a1f24')
    // microphone
    g.fillStyle = '#23303a'; g.fillRect(652, 392, 12, 160); g.beginPath(); g.roundRect(628, 300, 60, 104, 30); g.fill()
    g.fillStyle = '#40525f'; for (let y = 318; y < 370; y += 12) g.fillRect(636, y, 44, 4)
  }
})
for (const [i, m] of mouth.entries()) {
  const url = await page.evaluate(([m, t]) => (window.frame(m, t), document.getElementById('c').toDataURL('image/jpeg', 0.92)), [m, i / FPS])
  writeFileSync(`${W}/f${String(i).padStart(5, '0')}.jpg`, Buffer.from(url.split(',')[1], 'base64'))
}
await b.close()
run('ffmpeg', ['-y', '-v', 'error', '-framerate', String(FPS), '-i', `${W}/f%05d.jpg`, '-i', `${W}/voice.wav`, '-c:v', 'libvpx-vp9', '-crf', '36', '-b:v', '0', '-row-mt', '1', '-g', '48', '-pix_fmt', 'yuv420p', '-c:a', 'libopus', '-b:a', '64k', '-shortest', 'public/sample.webm'])
