# Dead Air

Dead Air cuts the pauses out of talking videos. It runs in your browser: the video is never uploaded, there is no account, and there is no watermark.

**[Open Dead Air](https://itsanusrafiq.github.io/deadair/)**

![The Dead Air editor, with the recording shown as tape and the cut pauses as striped leader](docs/editor.png)

Editing is the thing creators complain about most. In [an analysis of 27,555 YouTube creator comments](https://www.overseeros.com/blog/what-youtube-creators-struggle-with-most), editing and production was the largest group at 21.4%. Removing silence by hand is a large, dull part of that work.

## What it does

- **Cuts pauses.** It measures your room noise and your voice, then picks a level between them. Choose Gentle, Natural or Tight, or set it yourself.
- **Lets you overrule it.** Click any cut to put it back, drag its edges, or drag across the tape to cut more.
- **Makes shorts from long videos.** Select a part and press *Keep only this*.
- **Times captions to your voice.** Paste your script. The words are matched to your pauses, so the timing is corrected at every breath. English, Urdu, Hindi and other languages work, including right-to-left text. SRT and VTT files load too.
- **Reframes.** 9:16, 4:5, 1:1 or 16:9, with pan, zoom, opening text, and an optional punch-in that disguises jump cuts.
- **Handles sound.** Levels your voice, holds back loud peaks, and can loop music quietly underneath.
- **Exports** MP4 at 1080p or 720p, captions as SRT, a cover picture, and an EDL cut list for DaVinci Resolve or Premiere Pro.

## What it does not do

- It does not write captions by listening. You need a script or a subtitle file.
- It finds pauses by loudness. A fan or air conditioner is filtered out while measuring, but music or other people talking will hide them.
- It needs a browser with WebCodecs: recent Chrome, Edge or Safari. Automated tests cover Chromium only.
- Recordings over about 8 minutes are written straight to disk in Chrome and Edge. Other browsers hold the result in memory, so very long videos can run out.

## Keyboard

| Key | Action |
| --- | --- |
| Space or K | Play or pause |
| ← → | Move one second (with Shift, a tenth) |
| [ ] | Previous or next cut |
| S | Start a selection, then finish it |
| X | Cut the selection |
| B | Put the selected cut back |
| Ctrl Z, Ctrl Shift Z | Undo, redo |

## Run it

```sh
npm install
npm run dev
```

`npm test` runs the unit tests. `npm run build && npm run e2e` drives the built app in Chromium and needs ffmpeg and Playwright. One of those tests cuts a video of matching flashes and beeps, then checks that sound and picture still line up to within 0.05 seconds.

## How it is put together

- `src/core` holds the logic: silence, ranges, timeline, captions, EDL. It has no browser code.
- `src/media` reads, draws and writes video, using [Mediabunny](https://mediabunny.dev) over WebCodecs.
- `src/ui` is the Preact interface.

Edits are stored against the original recording, never the finished cut. That is why captions stay in place when you change a cut.

## Licence

MIT. The fonts (Archivo, Anton, Baloo 2, Baloo Bhaijaan 2) are under the SIL Open Font License, and Mediabunny is MPL-2.0. The sample clip uses a synthetic voice and is made by `scripts/sample.mjs`.
