// The campus walk's shows (performance.ts) against a fake show and a fake walk, as hasu-campus's
// CampusPerformanceSessionTest drives the Unity walk's PerformanceSession: gating, the show and song pickers, Replay, Next
// song and Esc, views and walking in the crowd, cancel while loading, failures giving the walk back, the song's end;
// the song list and the crowd's toggle while a show plays.
// node --experimental-strip-types --test src/campus/performance.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { NO_RECORDING, PREPARE_TIMEOUT_S, PerformanceSession } from "./performance.ts";

const NO_SONG_LIGHTING = "No song lighting in the data";

class Track {
  seconds = 0;
  length = 10;
  disposed = false;
  fail = null;
  read() {
    if (this.fail) throw this.fail;
    return { seconds: this.seconds, duration: this.length };
  }
  dispose() {
    this.disposed = true;
  }
}

class Show {
  title = "Fake show";
  subtitle = "Test venue · 2026-12-25";
  songs = [];
  members = [];
  crowd = false;
  preparing = false;
  progress = null;
  easeBack = true;
  views = [];
  walkable = false;
  hidesPlayer = true;
  open = () => new Track();
  tracks = [];
  begun = [];
  ended = 0;
  unloaded = 0;
  failBegin = false;
  failEnd = false;
  drawnAt = -1;
  view = null;
  constructor(...titles) {
    for (const t of titles) this.songs.push({ title: t, subtitle: this.title, note: null, start: 0, length: 180 });
  }
  get limits() {
    return { yaw: 30, pitchMin: -5, pitchMax: 10, distanceMin: -1, distanceMax: 3, easeBack: this.easeBack };
  }
  get last() {
    return this.tracks[this.tracks.length - 1];
  }
  hiddenMembers() {
    return this.members;
  }
  openTrack(song) {
    const t = this.open(song);
    this.tracks.push(t);
    return t;
  }
  begin(song) {
    if (this.failBegin) throw new Error("the set fell over");
    this.begun.push(song);
  }
  draw(seconds, view) {
    this.drawnAt = seconds;
    this.view = view;
  }
  end() {
    this.ended++;
    if (this.failEnd) throw new Error("the set wouldn't come down");
  }
  unload() {
    this.unloaded++;
  }
  describe(e) {
    return `Fake failed: ${e.message}`;
  }
}

/** The walk: her place, the follow camera's angle and the camera, as CampusStage keeps them. */
class Host {
  place = "38";
  at = { x: 0, y: 0, z: 0 };
  viewYaw = 0;
  camera = "walk";
  menuOpen = false;
  busy = false;
  followEnabled = true;
  held = false;
  stoodStill = 0;
  playerHidden = false;
  outfit = "3d_costume_1006103101";
  worn = [];
  hidden = new Set();
  calls = [];
  crowd = [];
  crowdOn = false;
  pickerTitle = null;
  picker = null;
  placeSet = 0;
  get blocked() {
    return this.menuOpen || this.busy;
  }
  playerAt() {
    return this.at;
  }
  standStill() {
    this.stoodStill++;
  }
  setPlayerHidden(h) {
    this.playerHidden = h;
  }
  saveWalk() {
    return { at: { ...this.at }, viewYaw: this.viewYaw, camera: this.camera };
  }
  restoreWalk(s, { place }) {
    this.camera = s.camera;
    if (place) {
      this.at = { ...s.at };
      this.viewYaw = s.viewYaw;
      this.placeSet++;
    }
  }
  wear(c) {
    this.worn.push(c);
    this.outfit = c;
  }
  hideMembers(cids) {
    for (const c of cids) this.hidden.add(c);
    this.calls.push(`hide ${cids.join(",")}`);
  }
  showMembers() {
    this.hidden.clear();
    this.calls.push("show");
  }
  setCrowd(on) {
    this.crowdOn = on;
    this.crowd.push(on);
  }
  showPicker(title, items) {
    this.pickerTitle = title;
    this.picker = items;
  }
  hidePicker() {
    this.picker = null;
  }
}

function setup() {
  const host = new Host();
  let now = 0;
  const session = new PerformanceSession(host, () => now);
  const clock = { advance: (s) => (now += s) };
  const addVenue = (...shows) => session.venues.add({ id: "fake", place: "38", name: "Fake venue", inReach: (p) => Math.hypot(p.x, p.y, p.z) < 3, shows });
  /** The walk as it was before the show: the camera, her shown and free, the members. */
  const walkBack = (when) => {
    assert.equal(session.active, false, when);
    assert.equal(host.followEnabled, true, `${when}: follow camera`);
    assert.equal(host.held, false, `${when}: held`);
    assert.equal(host.playerHidden, false, `${when}: she's still hidden`);
    assert.equal(host.camera, "walk", `${when}: camera`);
    assert.equal(host.hidden.size, 0, `${when}: members still hidden`);
  };
  /** A frame: the walk moved (the camera is the show's unless walking), then the session. */
  const frame = () => {
    if (session.active && !session.walking) host.camera = "show";
    session.frame();
  };
  return { host, session, clock, addVenue, walkBack, frame };
}

test("gating, the picker, Replay, Next song and Esc", () => {
  const { host, session, addVenue, walkBack, frame } = setup();
  const show = new Show("Opening", "Second song", "Finale");
  show.members = [1041, 1042];
  show.crowd = true;
  show.songs[2].note = NO_SONG_LIGHTING;
  const venue = addVenue(show);

  // out of reach, in another place, or with the walk taken: no venue, E does nothing
  host.at = { x: 0, y: 0, z: 5 };
  assert.equal(session.venueHere(), null, "out of reach");
  assert.equal(session.interact(), false);
  host.at = { x: 1, y: 0, z: 1 };
  host.place = "06";
  assert.equal(session.venueHere(), null, "another place");
  host.place = "38";
  host.menuOpen = true;
  assert.equal(session.interact(), false, "a menu open");
  host.menuOpen = false;
  host.busy = true;
  assert.equal(session.interact(), false, "the walk busy");
  host.busy = false;
  assert.equal(session.venueHere(), venue);

  // several songs: the picker first, the show's songs with their lengths and notes
  assert.equal(session.interact(), true);
  assert.equal(session.active, false);
  assert.equal(host.pickerTitle, "Fake show");
  assert.equal(host.picker.length, 3);
  assert.equal(host.picker[1].label, "Second song");
  assert.equal(host.picker[1].length, "3:00");
  assert.equal(host.picker[2].chip, NO_SONG_LIGHTING);
  assert.equal(host.picker[0].chip, null);
  host.picker[1].pick();
  assert.equal(host.picker, null, "the picker closes");
  assert.equal(session.active, true);
  assert.equal(session.show, show);
  assert.equal(session.songIndex, 1);
  assert.deepEqual(show.begun, [show.songs[1]]);
  assert.equal(session.title, "Second song");
  assert.equal(session.subtitle, "Fake show");
  assert.equal(session.note, null);
  assert.equal(host.followEnabled, false);
  assert.equal(host.held, true);
  assert.ok(host.stoodStill > 0, "leftover stride");
  assert.equal(host.playerHidden, true, "she watches hidden");
  assert.deepEqual([...host.hidden].sort(), [1041, 1042]);
  assert.deepEqual(host.crowd, [], "the crowd stays off (B, Crowd)");
  assert.equal(session.venueHere(), null, "no second start");
  assert.equal(session.interact(), false);

  // while the show prepares the clock waits; then it drives the show, the drag clamped to the show's limits
  show.preparing = true;
  show.last.seconds = 5;
  const drawn = show.drawnAt;
  frame();
  frame();
  assert.equal(session.seconds, 0, "the clock waits while the show prepares");
  assert.equal(show.drawnAt, drawn);
  show.preparing = false;
  show.last.seconds = 2;
  frame();
  assert.equal(session.seconds, 2);
  assert.equal(session.duration, 10);
  assert.equal(show.drawnAt, 2);
  session.moveView(50, 0, 0);
  frame();
  assert.equal(show.view.yaw, 30, "drag beyond the limit");

  // Next song: a new track, the old song taken down, the walk still locked and the adjustment cleared
  assert.equal(session.hasNextSong, true);
  assert.equal(session.offersSongs, true);
  const first = show.last;
  host.calls = [];
  assert.equal(session.nextSong(), true);
  assert.equal(first.disposed, true);
  assert.equal(show.ended, 1);
  assert.equal(show.begun[1], show.songs[2]);
  assert.equal(session.songIndex, 2);
  assert.equal(session.seconds, 0);
  assert.equal(session.note, NO_SONG_LIGHTING);
  assert.deepEqual(host.calls, ["show", "hide 1041,1042"], "the next song's performers");
  assert.equal(host.followEnabled, false);
  assert.equal(host.held, true);
  assert.equal(session.hasNextSong, false);
  assert.equal(session.nextSong(), false, "none after the last");
  show.last.seconds = 0.5;
  frame();
  assert.equal(show.view.yaw, 0, "the adjustment cleared");

  // Replay: the same song from its start; R does it too, N does nothing after the last song
  assert.equal(session.replay(), true);
  assert.equal(show.begun.length, 3);
  assert.equal(show.begun[2], show.songs[2]);
  assert.equal(show.ended, 2);
  assert.equal(session.key({ code: "KeyR" }), true);
  assert.equal(show.begun.length, 4, "R");
  session.key({ code: "KeyN" });
  assert.equal(show.begun.length, 4, "N after the last song");
  assert.equal(show.unloaded, 0, "unloaded before leaving");

  // Esc asks first: Esc again plays on (the show's keys waiting meanwhile), Enter leaves
  session.key({ code: "Escape" });
  assert.equal(session.confirmingLeave, true, "Esc asks");
  assert.equal(session.active, true, "still playing while it asks");
  session.key({ code: "KeyR" });
  assert.equal(show.begun.length, 4, "R waits while it asks");
  session.key({ code: "Escape" });
  assert.equal(session.confirmingLeave, false, "Esc again: stay");
  assert.equal(session.active, true);
  session.askLeave();
  assert.equal(session.confirmingLeave, true, "the bar's Leave asks");
  session.key({ code: "Enter" });
  walkBack("Esc, Enter");
  assert.equal(session.confirmingLeave, false);
  assert.equal(show.ended, 4);
  assert.equal(show.unloaded, 1);
  assert.ok(show.tracks.every((t) => t.disposed));
  assert.deepEqual(host.crowd, []);
  assert.deepEqual(host.worn, [], "her outfit didn't change");
  assert.equal(session.venueHere(), venue, "startable again");
});

test("views and walking in the crowd", () => {
  const { host, session, addVenue, walkBack, frame } = setup();
  const show = new Show("Song", "Next");
  Object.assign(show, { members: [1041], views: ["Arena", "Stand"], walkable: true, easeBack: false });
  addVenue(show);
  host.at = { x: 1, y: 0, z: 0 };
  assert.equal(session.interact(), true);
  host.picker[0].pick();
  assert.equal(session.active, true);
  // a walkable show starts with her walking in the crowd (the user, 2026-12-29); G to the show's camera
  assert.equal(session.walking, true, "walking in the crowd from the start");
  assert.equal(host.followEnabled, true);
  assert.equal(host.held, false);
  assert.equal(host.playerHidden, false, "she walks as herself");
  assert.equal(show.view.walking, true, "the show leaves the camera alone");
  session.key({ code: "KeyG" });
  assert.equal(session.walking, false);
  assert.equal(host.held, true);

  // the show's views: the first, V to the next (and round), the drag cleared on a switch and held where it's left
  assert.equal(session.offersViews, true);
  assert.equal(session.viewName, "Arena");
  show.last.seconds = 1;
  frame();
  session.moveView(12, 0, 0);
  for (let i = 0; i < 4; i++) {
    show.last.seconds += 1.5;
    frame();
  }
  assert.equal(show.view.yaw, 12, "the game's fixed camera keeps the angle it's given");
  session.key({ code: "KeyV" });
  frame();
  assert.equal(session.viewIndex, 1);
  assert.equal(session.viewName, "Stand");
  assert.equal(show.view.view, 1);
  assert.equal(show.view.yaw, 0, "a new view starts at its own angle");
  assert.equal(session.nextView(), true);
  assert.equal(session.viewIndex, 0, "round to the first");

  // G: walking in the crowd again, G again back
  assert.equal(session.canWalk, true);
  session.key({ code: "KeyG" });
  assert.equal(session.walking, true);
  assert.equal(host.followEnabled, true);
  assert.equal(host.held, false);
  assert.equal(host.playerHidden, false, "she walks in the crowd as herself");
  frame();
  assert.equal(show.view.walking, true);
  session.moveView(10, 0, 0);
  assert.equal(show.view.yaw, 0, "walking, the follow camera takes the drag");
  // V while walking: back to the view she left, not the next one
  session.key({ code: "KeyV" });
  assert.equal(session.walking, false);
  assert.equal(session.viewIndex, 0, "the view she left");
  assert.equal(session.setWalking(true), true);
  host.at = { x: 4, y: 0, z: 9 };
  host.viewYaw = 77;
  assert.equal(session.setWalking(false), true);
  assert.equal(host.followEnabled, false);
  assert.equal(host.held, true);
  assert.equal(host.playerHidden, true, "hidden again watching");
  assert.equal(session.setWalking(true), true);

  // Next song keeps her walking, shown
  assert.equal(session.nextSong(), true);
  assert.equal(session.walking, true);
  assert.equal(host.playerHidden, false, "shown, walking on into the next song");

  // Leave: back where she stood when it started, the follow camera's angle too
  session.leave();
  walkBack("Leave after walking");
  assert.equal(session.walking, false);
  assert.equal(host.placeSet, 1);
  assert.deepEqual(host.at, { x: 1, y: 0, z: 0 }, "where she stood");
  assert.equal(host.viewYaw, 0);

  // a show that leaves her where she stands, one of the crowd (The Buds): shown while she watches, and after
  const crowdShow = new Show("Only");
  Object.assign(crowdShow, { title: "In the crowd", hidesPlayer: false, members: [1031] });
  session.venues.add({ id: "fake", place: "38", name: "Fake venue", inReach: () => true, shows: [crowdShow] });
  assert.equal(session.interact(), true);
  assert.equal(session.active, true);
  assert.equal(host.held, true);
  assert.equal(host.playerHidden, false, "she watches as herself");
  session.leave();
  walkBack("Leave a show she watched as herself");

  // a show without views or walking: V and G do nothing, and her place isn't touched
  const plain = new Show("Only");
  plain.title = "Plain";
  session.venues.add({ id: "fake", place: "38", name: "Fake venue", inReach: () => true, shows: [plain] });
  assert.equal(session.interact(), true);
  assert.equal(session.offersViews, false);
  assert.equal(session.viewName, null);
  assert.equal(session.canWalk, false);
  assert.equal(session.setWalking(true), false);
  assert.equal(session.nextView(), false);
  assert.equal(session.key({ code: "KeyG" }), false);
  session.leave();
  assert.equal(host.placeSet, 1, "a show she didn't walk in leaves her where she is");
});

test("the show picker and one-song shows", () => {
  const { host, session, addVenue, walkBack } = setup();
  const single = new Show("Only song");
  single.title = "One-song show";
  const several = new Show("First", "Second");
  several.title = "Two-song show";
  addVenue(single, several);

  // a venue with several shows: its shows first; a show with one song starts as it's picked
  assert.equal(session.interact(), true);
  assert.equal(host.pickerTitle, "Fake venue");
  assert.deepEqual(host.picker.map((i) => i.label), ["One-song show", "Two-song show"]);
  host.picker[0].pick();
  assert.equal(host.picker, null);
  assert.equal(session.show, single);
  assert.equal(session.offersSongs, false, "no Replay or Next song for one song");
  assert.deepEqual(host.crowd, [], "a show without the crowd leaves it alone");
  assert.ok(!host.calls.some((c) => c.startsWith("hide")), "no performers to hide");
  session.leave();
  walkBack("Leave");

  // a show with several songs: its songs next
  assert.equal(session.interact(), true);
  host.picker[1].pick();
  assert.equal(host.pickerTitle, "Two-song show");
  assert.equal(host.picker.length, 2);
  host.picker[0].pick();
  assert.equal(session.show, several);
  assert.equal(session.songIndex, 0);
  session.leave();

  // one show with one song starts at once
  session.venues.add({ id: "fake", place: "38", name: "Fake venue", inReach: () => true, shows: [single] });
  host.picker = null;
  assert.equal(session.interact(), true);
  assert.equal(host.picker, null, "no picker for a single song");
  assert.equal(session.active, true);
  session.leave();

  // a venue whose stage is gone is out of reach
  let alive = true;
  session.venues.add({ id: "fake", place: "38", name: "Fake venue", inReach: () => true, shows: [single], alive: () => alive });
  assert.notEqual(session.venueHere(), null);
  alive = false;
  assert.equal(session.venueHere(), null, "its stage gone");
  session.venues.removePlace("38");
  assert.equal(session.venues.all.length, 0);

  // a show without songs (yet) is no show: no venue of only such shows, and the picker leaves it out
  const empty = new Show();
  empty.title = "Not loaded";
  session.venues.add({ id: "fake", place: "38", name: "Fake venue", inReach: () => true, shows: [empty] });
  assert.equal(session.venueHere(), null, "a venue whose shows have no songs");
  session.venues.add({ id: "fake", place: "38", name: "Fake venue", inReach: () => true, shows: [empty, single] });
  host.picker = null;
  assert.equal(session.interact(), true);
  assert.equal(host.picker, null, "only one show with songs: it starts");
  assert.equal(session.show, single);
  session.leave();
});

test("cancel, failures and the song's end", () => {
  const { host, session, clock, addVenue, walkBack, frame } = setup();
  const show = new Show("Song");
  show.members = [1043];
  show.crowd = true;
  addVenue(show);

  // cancel while loading: a track still loading reads zero length
  show.open = () => Object.assign(new Track(), { length: 0 });
  assert.equal(session.interact(), true);
  frame();
  frame();
  assert.equal(session.active, true);
  assert.equal(session.duration, 0);
  session.leave();
  assert.equal(show.last.disposed, true, "cancel while loading");
  assert.equal(show.ended, 1);
  assert.equal(show.unloaded, 1);
  walkBack("cancel while loading");

  // the track can't open (its audio missing): nothing of the walk changes, the error shows
  host.calls = [];
  host.crowd = [];
  show.open = () => {
    throw new Error("no audio");
  };
  assert.equal(session.interact(), false);
  assert.equal(session.error, "Fake failed: no audio");
  assert.equal(session.failedShow, show);
  assert.deepEqual(host.calls, []);
  assert.deepEqual(host.crowd, []);
  walkBack("missing audio");
  clock.advance(4.1);
  assert.equal(session.error, null, "the error goes after 4 s");

  // the show fails once the walk is locked: everything comes back
  show.open = () => new Track();
  show.failBegin = true;
  assert.equal(session.interact(), false);
  assert.match(session.error, /the set fell over/);
  assert.equal(show.last.disposed, true);
  assert.deepEqual(host.crowd, []);
  walkBack("failed begin");
  show.failBegin = false;

  // the track fails mid-song, and her outfit changed meanwhile: back to the walk in her own clothes
  host.crowd = [];
  assert.equal(session.interact(), true);
  assert.equal(session.error, null, "a new start clears the error");
  host.outfit = "3d_costume_1006104101";
  show.last.seconds = 3;
  frame();
  show.last.fail = new Error("Playback stalled");
  frame();
  walkBack("failed track");
  assert.match(session.error, /Playback stalled/);
  assert.deepEqual(host.worn, ["3d_costume_1006103101"]);

  // a show that never finishes preparing fails after the timeout (counted from its last progress), and gives the walk back
  show.preparing = true;
  assert.equal(session.interact(), true);
  frame();
  clock.advance(PREPARE_TIMEOUT_S - 1);
  show.progress = "Getting the recording… 40%";
  frame();
  clock.advance(PREPARE_TIMEOUT_S - 1);
  frame();
  assert.equal(session.active, true, "its progress moved: the wait starts over");
  assert.equal(session.prepareStatus, "Getting the recording… 40%");
  clock.advance(2);
  frame();
  walkBack("stuck preparing");
  assert.match(session.error, /too long/);
  show.preparing = false;
  show.progress = null;

  // the song's end leaves on its own
  assert.equal(session.interact(), true);
  show.last.seconds = show.last.length;
  frame();
  walkBack("the song's end");

  // a song's note can change over it (the recording's gaps)
  const gappy = new Show("Gappy");
  gappy.songs[0].noteAt = (s) => (s > 5 ? NO_RECORDING : null);
  session.venues.add({ id: "fake", place: "38", name: "Fake venue", inReach: () => true, shows: [gappy] });
  assert.equal(session.interact(), true);
  gappy.last.seconds = 6;
  frame();
  assert.equal(session.note, NO_RECORDING);
  session.leave();

  // Next song's track can't open: back to the walk too
  const two = new Show("A", "B");
  session.venues.add({ id: "fake", place: "38", name: "Fake venue", inReach: () => true, shows: [two] });
  assert.equal(session.interact(), true);
  host.picker[0].pick();
  two.open = () => {
    throw new Error("no B");
  };
  assert.equal(session.nextSong(), false);
  walkBack("failed Next song");
  assert.equal(two.unloaded, 1);

  // a song that throws coming down is logged and ended once; Next song goes on, Leave still gives the walk back
  two.open = () => new Track();
  two.failEnd = true;
  assert.equal(session.interact(), true);
  host.picker[0].pick();
  const ended = two.ended;
  assert.equal(session.nextSong(), true);
  assert.equal(two.ended, ended + 1);
  assert.equal(session.songIndex, 1);
  session.leave();
  assert.equal(two.ended, ended + 2, "each song ended once");
  walkBack("end throwing");
});

test("the song list and the crowd's toggle while a show plays", () => {
  const { host, session, addVenue, walkBack, frame } = setup();
  const show = new Show("Opening", "Second song", "Finale");
  show.crowd = true;
  addVenue(show);
  host.at = { x: 1, y: 0, z: 1 };
  session.interact();
  host.picker[0].pick();
  assert.equal(session.offersSongs, true);

  // L: the show's songs, the one playing marked; a pick plays it from its start, the walk still locked
  show.last.seconds = 4;
  frame();
  assert.equal(session.key({ code: "KeyL" }), true);
  assert.equal(host.pickerTitle, "Fake show");
  assert.deepEqual(host.picker.map((i) => i.current), [true, false, false]);
  const first = show.last;
  host.picker[2].pick();
  assert.equal(host.picker, null, "the list closes");
  assert.equal(session.songIndex, 2);
  assert.equal(session.title, "Finale");
  assert.equal(first.disposed, true);
  assert.equal(session.seconds, 0);
  assert.deepEqual(show.begun, [show.songs[0], show.songs[2]]);
  assert.equal(host.held, true, "still locked");

  // the list open when the song ends: it closes with the show, and a late pick does nothing
  session.openSongs();
  const late = host.picker[1];
  show.last.seconds = 10;
  frame();
  assert.equal(session.active, false);
  assert.equal(host.picker, null);
  late.pick();
  assert.equal(session.active, false, "a late pick");
  walkBack("the song's end with the list open");

  // the crowd: off by default, B or Crowd switch the walk's toggle, which stays so after the show
  session.interact();
  host.picker[0].pick();
  assert.equal(session.offersCrowd, true);
  assert.equal(session.crowdOn, false);
  assert.equal(session.key({ code: "KeyB" }), true);
  assert.equal(session.crowdOn, true);
  session.leave();
  assert.deepEqual(host.crowd, [true], "left on as she switched it");
  assert.equal(session.toggleCrowd(), false, "no show, no toggle");

  // a show without a crowd offers neither the button nor B; one song, no list
  const lone = new Show("Only");
  session.venues.add({ id: "fake", place: "38", name: "Fake venue", inReach: () => true, shows: [lone] });
  session.interact();
  assert.equal(session.offersCrowd, false);
  assert.equal(session.key({ code: "KeyB" }), false);
  assert.equal(session.offersSongs, false);
  assert.equal(session.openSongs(), false);
  session.leave();
});
