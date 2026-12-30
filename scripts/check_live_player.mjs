#!/usr/bin/env node
/**
 * Steps the player's state machine (src/live/player/state.ts) without a browser and checks it against
 * idol-live-house-simulator.ai.studio's behaviour (jump heights, 跳びポ arc and ceiling, UO cycle, clap
 * on the beat), so a change to the port can't quietly change how it feels.
 *
 *   node --experimental-strip-types scripts/check_live_player.mjs
 */
import { PlayerState } from "../src/live/player/state.ts";

const DT = 1 / 120;
let failed = 0;
const check = (what, ok, detail) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail ? `: ${detail}` : ""}`);
  if (!ok) failed++;
};
const near = (v, want, tol) => Math.abs(v - want) <= tol;

/** Run until done() or `max` seconds; returns the peak height and the time it took. */
function run(s, max, done = () => false) {
  let peak = s.y, t = 0;
  while (t < max) {
    s.update(DT);
    t += DT;
    peak = Math.max(peak, s.y);
    if (done()) break;
  }
  return { peak, t };
}

{
  const s = new PlayerState();
  s.startJump();
  s.update(DT);
  s.endJump(); // a tap
  const { peak } = run(s, 2, () => s.y === 0);
  check("tap jump peaks at ~0.20 m", near(peak, 0.2, 0.03), peak.toFixed(3));
}
{
  const s = new PlayerState();
  s.startJump(); // held
  const { peak, t } = run(s, 2, () => s.y === 0 && s.vy === 0);
  check("held jump peaks at ~1.05 m", near(peak, 1.05, 0.06), peak.toFixed(3));
  check("held jump lands within ~0.45 s", t < 0.5, `${t.toFixed(3)} s`);
}
{
  const s = new PlayerState();
  s.toggleTobipo();
  check("跳びポ starts with a crouch", s.tobipo === "crouch");
  run(s, 0.6, () => s.tobipo === "airborne");
  check("crouch launches after 0.5 s", s.tobipo === "airborne");
  const { peak, t } = run(s, 2, () => s.tobipo === "idle");
  check("跳びポ arc peaks at ~2.04 m", near(peak, 2.04, 0.08), peak.toFixed(3));
  check("跳びポ airtime ~0.71 s", near(t, 0.71, 0.05), `${t.toFixed(3)} s`);
}
{
  const s = new PlayerState();
  s.setCeiling(6.4); // the site's hall
  s.toggleTobipo();
  run(s, 0.55);
  s.startJump(); // Space mid-air: super launch
  check("Space during 跳びポ super-launches", s.tobipo === "superLaunch");
  run(s, 5, () => s.tobipo === "impaled");
  check("super launch sticks in the ceiling at 5.25 m", s.tobipo === "impaled" && near(s.y, 5.25, 1e-6), s.y.toFixed(3));
  run(s, 1.9);
  check("no death screen before 2 s", !s.hud().isCeilingDead);
  run(s, 0.2);
  check("death screen at 2 s", s.hud().isCeilingDead);
  s.startJump();
  check("Space doesn't respawn before 2.5 s", s.tobipo === "impaled");
  run(s, 0.5);
  s.startJump();
  check("Space respawns after 2.5 s", s.tobipo === "idle" && s.y === 0);
  s.setCeiling(null);
  s.toggleTobipo();
  run(s, 0.55);
  s.startJump();
  run(s, 30, () => s.tobipo === "impaled");
  check("open air: flies off into the sky", s.hud().inSky && s.y === 25, s.y.toFixed(1));
}
{
  const s = new PlayerState();
  const seen = [s.uoMode];
  for (let i = 0; i < 3; i++) {
    s.cycleUo();
    seen.push(s.uoMode);
  }
  check("UO cycles none → hold → spin → none", seen.join() === "none,hold,spin,none", seen.join());
  s.cycleUo();
  check("UO hold shows an orange right penlight", s.props().right && !s.props().left && s.props().hex === 0xff8c00);
  s.cycleUo();
  check("UO spin shows both", s.props().right && s.props().left);
}
{
  // held clap: one clap per beat at 148 BPM (hands together when the left elbow's z peaks)
  const s = new PlayerState();
  s.startClap();
  run(s, 1); // past the single clap and the blend
  let claps = 0, prev = s.pose.lElZ, rising = false;
  for (let t = 0; t < 10; t += DT) {
    s.update(DT);
    const v = s.pose.lElZ;
    if (v > prev) rising = true;
    else if (rising && v < prev) {
      claps++;
      rising = false;
    }
    prev = v;
  }
  check("held clap: 148 BPM → ~24.7 claps in 10 s", near(claps, 24.7, 1.2), String(claps));
  s.endClap();
  run(s, 0.3);
  check("letting go of C stops clapping", s.activeSubAction === "none");
}
{
  const s = new PlayerState();
  s.startClap();
  s.endClap(); // a tap
  run(s, 0.3);
  check("a tapped C claps once and stops", s.activeSubAction === "none");
}
{
  const s = new PlayerState();
  for (const t of [0, 0.5, 1, 1.5, 2]) s.tap(t);
  check("tap tempo: taps 0.5 s apart → 120 BPM", s.bpm === 120, String(s.bpm));
  s.toggleKougai();
  check("光害 shows the fan only", s.props().fan && !s.props().right && !s.props().left);
  s.startJump();
  check("no jumping in 光害 mode", s.y === 0 && s.vy === 0);
}

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
