// Drives the built app in Chromium. Needs ffmpeg and Playwright. Run `npm run build` first.
// Usage: node tests/e2e.mjs [folder for screenshots]
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { preview } from 'vite'

const { chromium } = createRequire(import.meta.url)('playwright')
const dir = mkdtempSync(path.join(tmpdir(), 'deadair-'))
const shots = process.argv[2]
const f = (n) => path.join(dir, n)
const ff = (...a) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...a])

const beep = "aevalsrc='0.4*sin(2*PI*1000*t)*lt(mod(t,2),0.4)':s=48000:d=12"
const flash = "drawbox=c=white:t=fill:enable='lt(mod(t,2),0.4)'"
ff('-f', 'lavfi', '-i', 'color=black:s=640x360:r=30:d=12', '-f', 'lavfi', '-i', beep, '-vf', flash, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f('sync.mp4'))
ff('-f', 'lavfi', '-i', 'testsrc=s=640x360:r=30:d=6', '-f', 'lavfi', '-i', beep.replace('48000:d=12', '44100:d=6'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', f('flat.mp4'))
ff('-display_rotation', '90', '-i', f('flat.mp4'), '-c', 'copy', f('phone.mp4'))
ff('-i', f('flat.mp4'), '-an', '-c', 'copy', f('mute.mp4'))
ff('-i', f('flat.mp4'), '-vn', '-c', 'copy', f('sound.m4a'))
ff('-f', 'lavfi', '-i', 'testsrc=s=320x240:r=15:d=3', '-f', 'lavfi', '-i', 'anullsrc=r=48000', '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f('silent.mp4'))
// A loud 60 Hz hum all the way through, and a steady tone to use as music.
ff('-f', 'lavfi', '-i', 'color=gray:s=320x180:r=15:d=8', '-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*60*t)+0.2*sin(2*PI*700*t)*lt(mod(t,2),0.8)':s=48000:d=8", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f('fan.mp4'))
ff('-f', 'lavfi', '-i', 'sine=f=440:d=1:r=44100', f('music.wav'))
// Surround sound with the voice in the centre only, and a picture that ends before the sound does.
ff('-i', f('sync.mp4'), '-c:v', 'copy', '-af', 'pan=5.1|FC=c0', '-c:a', 'aac', '-t', '6', f('surround.mp4'))
ff('-f', 'lavfi', '-i', 'color=gray:s=320x180:r=30:d=5', '-f', 'lavfi', '-i', beep.replace('d=12', 'd=8'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f('short-picture.mp4'))
writeFileSync(f('junk.mp4'), Buffer.alloc(5000, 7))

const server = await preview({ preview: { port: 4199, strictPort: false }, logLevel: 'error' })
const url = server.resolvedUrls.local[0]
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })

async function open(file, options = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...options })
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.errors = []
  page.on('pageerror', (e) => page.errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && page.errors.push(m.text()))
  await page.goto(url)
  if (file) await page.locator('input[type=file]').setInputFiles(file)
  return page
}
const editor = (page) => page.waitForSelector('.editor', { timeout: 20000 })
const tab = (page, name) => page.getByRole('tab', { name }).click()
const cutCount = async (page) => parseInt(await page.locator('.list-head h2').innerText())
async function save(page, out) {
  await tab(page, 'Export')
  await page.getByText('720p').click()
  await page.getByRole('button', { name: 'Export video' }).click()
  await page.waitForSelector('.done .primary, .error', { timeout: 60000 })
  const [d] = await Promise.all([page.waitForEvent('download'), page.locator('.done .primary').click()])
  await d.saveAs(out)
}
const probe = (file) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file])).streams
const detect = (file, filter, re) => [...spawnSync('ffmpeg', ['-i', file, ...filter, '-f', 'null', '-'], { encoding: 'utf8' }).stderr.matchAll(re)].map((m) => +m[1])

const tests = {
  async 'sound and picture stay together through cuts'() {
    const page = await open(f('sync.mp4'))
    await editor(page)
    assert.equal(await cutCount(page), 6)
    await save(page, f('sync-out.mp4'))
    const picture = detect(f('sync-out.mp4'), ['-vf', 'blackdetect=d=0.05:pix_th=0.3'], /black_end:([\d.]+)/g)
    const sound = detect(f('sync-out.mp4'), ['-af', 'silencedetect=n=-35dB:d=0.05'], /silence_end: ([\d.]+)/g)
    const pairs = picture.slice(0, 5).map((t) => [t, sound.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a))])
    assert.ok(pairs.length >= 4, `found ${pairs.length} flashes`)
    for (const [v, a] of pairs) assert.ok(Math.abs(v - a) < 0.05, `picture at ${v}, sound at ${a}`)
    const [v, a] = probe(f('sync-out.mp4'))
    assert.ok(Math.abs(v.duration - a.duration) < 0.06, `${v.duration} and ${a.duration}`)
    assert.deepEqual([v.codec_name, a.codec_name, v.width, v.height], ['h264', 'aac', 720, 1280])
    assert.deepEqual(page.errors, [])
  },
  async 'a sideways phone video is upright'() {
    const page = await open(f('phone.mp4'))
    await editor(page)
    await tab(page, 'Frame')
    await page.getByText('Original', { exact: true }).click()
    await save(page, f('phone-out.mp4'))
    const [v, a] = probe(f('phone-out.mp4'))
    assert.deepEqual([v.width, v.height, a.sample_rate, a.channels], [720, 1280, '44100', 2])
    assert.deepEqual(page.errors, [])
  },
  async 'files it cannot use get a clear reason'() {
    for (const [name, text] of [['junk.mp4', /not a video/], ['mute.mp4', /no sound/], ['sound.m4a', /no picture/]]) {
      const page = await open(f(name))
      assert.match(await page.locator('[role=alert]').innerText({ timeout: 10000 }), text)
      assert.deepEqual(page.errors, [])
      await page.context().close()
    }
  },
  async 'a silent recording is left whole'() {
    const page = await open(f('silent.mp4'))
    await editor(page)
    assert.equal(await cutCount(page), 0)
    await save(page, f('silent-out.mp4'))
    assert.ok(Math.abs(probe(f('silent-out.mp4'))[0].duration - 3) < 0.15)
  },
  async 'surround sound keeps the voice'() {
    const page = await open(f('surround.mp4'))
    await editor(page)
    await save(page, f('surround-out.mp4'))
    const [peak] = detect(f('surround-out.mp4'), ['-af', 'volumedetect'], /max_volume: (-?[\d.]+)/g)
    assert.ok(peak > -20, `loudest sound is ${peak} dB`)
  },
  async 'the picture freezes when it ends before the sound'() {
    const page = await open(f('short-picture.mp4'))
    await editor(page)
    await save(page, f('short-out.mp4'))
    const [v, a] = probe(f('short-out.mp4'))
    assert.ok(Math.abs(v.duration - a.duration) < 0.06, `${v.duration} and ${a.duration}`)
    assert.deepEqual(page.errors, [])
  },
  async 'a loud fan does not hide the pauses'() {
    const page = await open(f('fan.mp4'))
    await editor(page)
    assert.equal(await cutCount(page), 4)
  },
  async 'music runs under the whole cut and fades out'() {
    const page = await open(f('sync.mp4'))
    await editor(page)
    await tab(page, 'Sound')
    await page.locator('[data-music]').setInputFiles(f('junk.mp4'))
    await page.getByText(/music file could not be opened/).waitFor()
    await page.locator('[data-music]').setInputFiles(f('music.wav'))
    await page.getByText('music.wav').waitFor()
    await save(page, f('music-out.mp4'))
    const level = (from, to) => detect(f('music-out.mp4'), ['-af', `atrim=${from}:${to},bandpass=f=440:w=60,volumedetect`], /mean_volume: (-?[\d.]+)/g)[0]
    const [middle, end] = [level(1, 2), level(3.35, 3.5)]
    assert.ok(middle > -45 && middle < -28, `music is at ${middle} dB`)
    assert.ok(end < middle - 6, `it ends at ${end} dB`)
    assert.deepEqual(page.errors, [])
  },
  async 'edits, undo and coming back later'() {
    const page = await open(f('sync.mp4'))
    await editor(page)
    await page.getByRole('button', { name: /Put back the cut/ }).nth(1).click()
    assert.equal(await cutCount(page), 5)
    const box = await page.locator('.reel canvas').boundingBox()
    const x = (t) => box.x + (t / 12) * box.width
    // Drag over the piece that was just put back, and cut it by hand.
    await page.mouse.move(x(2.9), box.y + 25)
    await page.mouse.down()
    await page.mouse.move(x(3.4), box.y + 25, { steps: 5 })
    await page.mouse.up()
    await page.getByRole('button', { name: 'Cut this' }).click()
    assert.equal(await cutCount(page), 6)
    await page.keyboard.press('Control+z')
    assert.equal(await cutCount(page), 5)
    await page.keyboard.press('Control+Shift+z')
    assert.equal(await cutCount(page), 6)
    // Drag the edge of a cut.
    const before = await page.locator('.sum b').innerText()
    await page.mouse.move(x(6.5), box.y + 60)
    await page.mouse.down()
    await page.mouse.move(x(7.9), box.y + 60, { steps: 8 })
    await page.mouse.up()
    assert.notEqual(await page.locator('.sum b').innerText(), before)
    await page.keyboard.press('Control+z')
    assert.equal(await page.locator('.sum b').innerText(), before)
    await page.waitForTimeout(600)
    await page.reload()
    await page.locator('input[type=file]').setInputFiles(f('sync.mp4'))
    await editor(page)
    assert.equal(await cutCount(page), 6)
    assert.match(await page.locator('.toast').innerText(), /last edit/)
    // Keep only one part.
    await page.mouse.move(x(3.95), box.y + 25)
    await page.mouse.down()
    await page.mouse.move(x(8), box.y + 25, { steps: 5 })
    await page.mouse.up()
    await page.getByRole('button', { name: 'Keep only this' }).click()
    assert.match(await page.locator('.time').innerText(), /0:00\.\d of 0:0[12]/)
    assert.deepEqual(page.errors, [])
  },
  async 'captions in Urdu, SRT out and cover picture'() {
    const page = await open(f('sync.mp4'))
    await editor(page)
    await tab(page, 'Captions')
    await page.locator('#script').fill('السلام علیکم دوستو۔ آج ہم ویڈیو بنائیں گے۔ नमस्ते दोस्तों। Hello again friends.')
    await page.getByRole('button', { name: 'Make captions' }).click()
    assert.ok((await page.locator('.captions li').count()) >= 4)
    await page.locator('.stamp').first().click()
    await page.waitForTimeout(400)
    if (shots) await page.screenshot({ path: path.join(shots, 'urdu.png') })
    await tab(page, 'Export')
    const [srt] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Save captions/ }).click()])
    assert.equal(srt.suggestedFilename(), 'sync.srt')
    const [png] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Save cover/ }).click()])
    await png.saveAs(f('cover.png'))
    assert.deepEqual([probe(f('cover.png'))[0].width, probe(f('cover.png'))[0].height], [1080, 1920])
    assert.deepEqual(page.errors, [])
  },
  async 'stopping an export leaves the editor usable'() {
    const page = await open(f('sync.mp4'))
    await editor(page)
    await tab(page, 'Export')
    await page.getByRole('button', { name: 'Export video' }).click()
    await page.getByRole('button', { name: 'Stop' }).click()
    await page.getByRole('button', { name: 'Export video' }).waitFor()
    assert.equal(await page.locator('.error').count(), 0)
    await save(page, f('again.mp4'))
    assert.deepEqual(page.errors, [])
  },
  async 'playing skips the cuts'() {
    const page = await open(f('sync.mp4'))
    await editor(page)
    await page.locator('body').press('k')
    await page.waitForTimeout(6000)
    // Six short beeps with breathing room last about 3.5 s, so it must have reached the end and stopped.
    const [now, total] = (await page.locator('.time').innerText()).match(/[\d.]+(?=\s|$)/g).map(Number)
    assert.ok(Math.abs(now - total) < 0.15, `${now} of ${total}`)
    await page.getByRole('button', { name: 'Play', exact: true }).waitFor({ timeout: 1000 })
  },
  async 'fits a phone and dark mode'() {
    const phone = { viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true, colorScheme: 'dark' }
    const front = await open(null, phone)
    assert.equal(await front.evaluate(() => document.documentElement.scrollWidth), 375, 'the front page is wider than the screen')
    if (shots) await front.waitForTimeout(3500), await front.screenshot({ path: path.join(shots, 'phone-front.png') })
    const page = await open(f('sync.mp4'), phone)
    await editor(page)
    // Select by tapping, because dragging scrolls the tape on a phone.
    const box = await page.locator('.reel canvas').boundingBox()
    await page.touchscreen.tap(box.x + (box.width * 4.05) / 12, box.y + 25)
    await page.getByRole('button', { name: 'Select from here' }).tap()
    await page.touchscreen.tap(box.x + (box.width * 4.35) / 12, box.y + 25)
    await page.getByRole('button', { name: 'Select to here' }).tap()
    const before = await page.locator('.sum b').innerText()
    if (shots) await page.screenshot({ path: path.join(shots, 'phone-select.png') })
    await page.getByRole('button', { name: 'Keep only this' }).tap()
    assert.notEqual(await page.locator('.sum b').innerText(), before)
    for (const name of ['Cuts', 'Captions', 'Frame', 'Sound', 'Export']) {
      await tab(page, name)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375, `${name} is wider than the screen`)
      if (shots) await page.screenshot({ path: path.join(shots, `phone-${name}.png`) })
    }
    assert.deepEqual(page.errors, [])
  },
}

for (const colorScheme of ['light', 'dark']) {
  tests[`accessibility, ${colorScheme}`] = async () => {
    const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
    const page = await open(null, { colorScheme, reducedMotion: 'reduce' })
    const check = async (where) => {
      await page.evaluate(axe)
      const bad = await page.evaluate(async () => (await window.axe.run()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target} ${n.any[0]?.message ?? ''}`).slice(0, 3).join(' | ')}`))
      assert.deepEqual(bad, [], where)
    }
    await check('front page')
    await page.getByRole('button', { name: 'Try the sample' }).click()
    await editor(page)
    await check('cuts')
    await tab(page, 'Captions')
    await page.getByRole('button', { name: 'Make captions' }).click()
    for (const name of ['Captions', 'Frame', 'Sound', 'Export']) {
      await tab(page, name)
      await check(name)
    }
  }
}

let failed = 0
const queue = Object.entries(tests)
await Promise.all(
  Array.from({ length: 3 }, async () => {
    for (let t = queue.shift(); t; t = queue.shift()) {
      try {
        await t[1]()
        console.log(`ok    ${t[0]}`)
      } catch (e) {
        failed++
        console.log(`FAIL  ${t[0]}\n${e.stack}`)
      }
    }
  }),
)
await browser.close()
await server.close()
process.exit(failed ? 1 : 0)
