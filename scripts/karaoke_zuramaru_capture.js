// Capture a ZuraMaru lyric video's frames for karaoke_zuramaru.py (#139): a Playwright snippet for the VS Code
// browser's runPlaywrightCode (the body of an async function of `page`, hence the top-level await and return), on a
// tab signed in to YouTube (yt-dlp and headless Chrome are bot-walled from this network, 2026-12-17). Start
// `uv run scripts/karaoke_zuramaru.py serve` first, set VIDEOS, run it.
//
// The VS Code browser (Electron) has H.264 but no AAC or Opus decoder, so YouTube refuses to play ("Your browser can't
// play this video"). The init script below tells the player audio is supported and hands it a SourceBuffer that
// swallows the audio, so the picture plays silently. Frames are 960x540 JPEGs, one every 0.5 s, sought one at a time
// (deterministic, and a hidden tab's timers don't matter), at 1080p. About 2 minutes for a 4-minute video; with several
// videos the tool call times out but the capture carries on (each video's meta.json lands when it's done).
const VIDEOS = ['pirrCC5OE6M'];
const SINK = 'http://127.0.0.1:18765';

await page.addInitScript(() => {
  const isAudio = t => /^audio\//i.test(t);
  const unplayable = t => /^video\/webm/i.test(t) || /av01/i.test(t);
  const canAudio = t => isAudio(t) && /mp4a|opus/.test(t);
  const isType = MediaSource.isTypeSupported.bind(MediaSource);
  MediaSource.isTypeSupported = t => unplayable(t) ? false : canAudio(t) ? true : isType(t);
  const canPlay = HTMLMediaElement.prototype.canPlayType;
  HTMLMediaElement.prototype.canPlayType = function (t) { return unplayable(t) ? '' : canAudio(t) ? 'probably' : canPlay.call(this, t); };
  const add = MediaSource.prototype.addSourceBuffer;
  MediaSource.prototype.addSourceBuffer = function (type) {
    if (!isAudio(type)) return add.call(this, type);
    const ms = this, sb = new EventTarget();
    Object.assign(sb, {mode: 'segments', updating: false, timestampOffset: 0, appendWindowStart: 0, appendWindowEnd: Infinity});
    Object.defineProperty(sb, 'buffered', {get() { const e = ms.duration > 0 && isFinite(ms.duration) ? ms.duration : 1e6; return {length: 1, start: () => 0, end: () => e}; }});
    const done = () => {
      sb.updating = true; sb.dispatchEvent(new Event('updatestart'));
      setTimeout(() => { sb.updating = false; sb.dispatchEvent(new Event('update')); sb.dispatchEvent(new Event('updateend')); }, 0);
    };
    Object.assign(sb, {appendBuffer: done, remove: done, abort() {}, changeType() {}});
    for (const ev of ['updatestart', 'update', 'updateend', 'error', 'abort']) {
      let h = null;
      Object.defineProperty(sb, 'on' + ev, {get: () => h, set(f) { if (h) sb.removeEventListener(ev, h); h = f; if (f) sb.addEventListener(ev, f); }});
    }
    return sb;
  };
});

const capture = async ({id, sink}) => {
  const p = document.getElementById('movie_player'), v = document.querySelector('video');
  p.mute(); p.pauseVideo();
  const c = document.createElement('canvas'); c.width = 960; c.height = 540;
  const g = c.getContext('2d');
  const end = p.getDuration() - 0.05;
  let n = 0, missed = 0;
  for (let t = 0; t <= end; t = +(t + 0.5).toFixed(3)) {
    await new Promise(res => {
      const f = () => { v.removeEventListener('seeked', f); res(); };
      v.addEventListener('seeked', f); p.seekTo(t, true); setTimeout(f, 8000);
    });
    for (let k = 0; v.readyState < 2 && k < 100; k++) await new Promise(r => setTimeout(r, 50));
    p.pauseVideo();
    // a seek that stalled past 8 s shows the previous frame: leave the gap rather than file it under the wrong time
    if (Math.abs(v.currentTime - t) > 0.1 || v.readyState < 2) { missed++; continue; }
    g.drawImage(v, 0, 0, 960, 540);
    // toDataURL, not toBlob: toBlob is throttled to 1 a second in a hidden tab
    const bin = atob(c.toDataURL('image/jpeg', 0.9).split(',')[1]);
    const body = Uint8Array.from(bin, ch => ch.charCodeAt(0));
    await fetch(`${sink}/${id}/f_${String(Math.round(t * 1000)).padStart(7, '0')}_${v.videoHeight}.jpg`, {method: 'POST', body});
    n++;
  }
  const pr = p.getPlayerResponse().videoDetails;
  const meta = {id, title: pr.title, dur: +pr.lengthSeconds, desc: pr.shortDescription, done: n, missed};
  await fetch(`${sink}/${id}/meta.json`, {method: 'POST', body: JSON.stringify(meta)});
  return meta;
};

const log = [];
for (const id of VIDEOS) {
  // one video that doesn't load (the tab signed out: YouTube's bot check) mustn't stop the rest; error.txt says why
  try {
    await page.goto('https://www.youtube.com/watch?v=' + id);
    await page.waitForFunction(() => {
      const p = document.getElementById('movie_player');
      return p && p.getDuration && p.getDuration() > 0 && document.querySelector('video')?.readyState >= 2;
    }, null, {timeout: 60000});
    await page.evaluate(() => document.getElementById('movie_player').setPlaybackQualityRange('hd1080', 'hd1080'));
    await page.waitForTimeout(2500);
    const meta = await page.evaluate(capture, {id, sink: SINK});
    log.push([id, meta.title, meta.dur, meta.done, meta.missed]);
  } catch (e) {
    log.push([id, 'error', String(e).slice(0, 160)]);
    await page.evaluate(({id, sink, e}) => fetch(`${sink}/${id}/error.txt`, {method: 'POST', body: e}), {id, sink: SINK, e: String(e)})
      .catch(() => {});
  }
}
return log;
