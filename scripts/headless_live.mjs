// The choreo viewer in headless Chrome, shared by scripts/live_capture.mjs (stills), scripts/render_home_clips.mjs (the
// front page's clips) and scripts/live_perf.mjs. Chrome itself is scripts/headless_chrome.mjs (re-exported here).
import { sleep } from "./headless_chrome.mjs";

export { launchChrome, sleep, withTimeout } from "./headless_chrome.mjs";

/**
 * Opens `url` at live time `t` (`&t=`, so the viewer's own loop sits there: lights and eased cameras as a seek
 * leaves them) and waits for what the viewer's own "busy" waits for (motion, the costumes worn at t, the venue and
 * its lighting, the screens), then for the late pieces: the venue switched on when the link asks for `stage=1`, the
 * lip and helper-bone chunks and the costumes' full-size textures (`timedReady`, which the Export dialog waits on too)
 * the stream's camera data
 * (camera.json, the song's camera file) and the cloth's run-in after the paused landing (#538). Those are waited on `extraWaitMs` longer, then given up with a warning.
 * -> the late pieces that didn't come.
 */
export async function openLiveAt({ send, evaluate }, url, t, { extraWaitMs = 30000 } = {}) {
  const u = new URL(url);
  u.searchParams.set("t", String(t));
  await send("Page.navigate", { url: u.toString() });
  const started = Date.now();
  for (;;) {
    await sleep(1000);
    const state = await evaluate(`(() => {
      const s = window.__liveStage;
      // the new document's stage, not the last time's (navigation replaces it)
      if (!s || new URLSearchParams(location.search).get("t") !== ${JSON.stringify(String(t))}) return null;
      return {
        core: s.store.isReady(${t}) && !s.pendingStageModels(${t}).length && s.stageReady && !s.stageLoading
          && s.rigsLoading() === 0 && s.screensReady(${t}),
        // stage=1 turns the venue on from an effect after the stage exists (until then stageReady reads true); an
        // audio-only live never turns it on
        venue: !s.index.stage || !${JSON.stringify(u.searchParams.get("stage") === "1")} || s.showStage,
        // the lip and helper-bone chunks, and apart from them the costumes' full-size textures (timedReady waits for both;
        // topMipsOnStage is a TypeScript-private member: a rename breaks this at run time)
        lips: s.lips.ready(${t}) && (!s.subBones || s.subs.ready(${t})),
        "full-size textures": !s.topMipsOnStage?.(),
        // a paused landing's cloth run in (LiveStage.clothSettling, #538)
        cloth: !s.clothSettling?.(),
        // a view=onair link: On air turned on and the stream's camera files at t there (OnAirCamera.loaded; null = the live
        // has none). onAir and onAirCam are TypeScript-private: a rename reads as not loaded, so it warns, not skips
        camera: ${JSON.stringify(u.searchParams.get("view") !== "onair")}
          || (s.onAir === true && (s.onAirCam === null || s.onAirCam?.loaded(${t}) === true)),
      };
    })()`, 10000).catch(() => null);
    const late = state ? ["venue", "lips", "full-size textures", "camera", "cloth"].filter((k) => !state[k]) : [];
    if (state?.core && !late.length) return [];
    const waited = Date.now() - started;
    if (state?.core && waited > extraWaitMs) {
      console.warn(`t=${t}: going on without ${late.join(", ")} (not loaded in time)`);
      return late;
    }
    if (waited > 300000) throw new Error(`t=${t}: timed out loading (${JSON.stringify(state)})`);
  }
}
