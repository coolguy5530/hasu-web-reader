import { PerformanceSession, type PerformanceHost, type PickerItem } from "./performance";
import { CAMPUS_PLACE, type CampusStage, type WalkSnapshot } from "./campusStage";
import { BUDS, budsShow } from "./liveShow";
import { HallConcerts } from "./hallConcerts";
import type { KeyLike } from "./walkState";

/** A venue that couldn't be set up (its index or layout didn't load) is tried again after this long. */
const REGISTER_RETRY_MS = 30_000;

/** A list the session asks the page to show (a venue's shows, a show's songs). */
export interface ShowPickerState {
  title: string;
  /** A line under the title (a show's songs: the show's date). */
  sub?: string | null;
  items: PickerItem[];
}

/**
 * The campus walk's shows on its stage (port plan item 12, docs/campus.md "Shows"): the performance session
 * (performance.ts) with the stage as its host, the Unity walk's `CampusBootstrap` side of it (`IPerformanceHost`, its
 * `Act.Perform`, `Busy` while performing). E at a venue in reach is the walk's "perform" act; a show playing holds the
 * walk busy ("performing": no talks, doors or Walk as meanwhile) and has the keys as the walk's `show` layer, which
 * passes the movement keys on to the walk while she walks in the crowd; the session runs each frame after the walk has
 * moved (CampusStage.onFrame), and a drag or the wheel turn and pull the show's view instead of the follow camera's.
 * Venues register on `session.venues` (The Buds' stage: item 13; the halls' concerts in their places: item 23,
 * hallConcerts.ts).
 */
export class CampusShows {
  readonly session: PerformanceSession<WalkSnapshot>;
  /** The list open now (the page draws it: ShowPicker), and who's told when it opens or closes. */
  picker: ShowPickerState | null = null;
  onPicker?: (p: ShowPickerState | null) => void;
  private closePicker: (() => void) | null = null;
  /** The open list's own keys (ShowPicker: its highlight and Enter), before Esc. */
  private pickerKeys: ((e: KeyLike) => boolean) | null = null;
  private closeLayer: (() => void) | null = null;
  private letGo: (() => void) | null = null;
  private stopListening: () => void;
  private registered = false;
  private halls: HallConcerts;
  /** A registration that failed (a fetch) is tried again from then (performance.now()). */
  private retryAt = 0;
  private disposed = false;

  constructor(private stage: CampusStage) {
    const host: PerformanceHost<WalkSnapshot> = {
      get place() {
        return stage.place;
      },
      playerAt: () => stage.playerPosition,
      // something else has the walk: not ready, busy, or a layer over it (a talk, a menu, the map, a minigame)
      get blocked() {
        return stage.walk.status !== "ready" || stage.walk.busy || stage.walk.top !== "walk";
      },
      get followEnabled() {
        return stage.followEnabled;
      },
      set followEnabled(on: boolean) {
        stage.followEnabled = on;
      },
      get held() {
        return stage.held;
      },
      set held(on: boolean) {
        stage.held = on;
      },
      standStill: () => stage.standStill(),
      setPlayerHidden: (hidden) => stage.setPlayerHidden(hidden),
      saveWalk: () => stage.saveWalk(),
      restoreWalk: (s, opts) => stage.restoreWalk(s, opts),
      get outfit() {
        return stage.playerKey;
      },
      wear: (costume) => void stage.wear(costume),
      hideMembers: (cids) => stage.hideMembers(cids),
      showMembers: () => stage.hideMembers([]),
      get crowdOn() {
        return stage.crowdOn;
      },
      setCrowd: (on) => stage.setCrowd(on),
      showPicker: (title, items, sub) => this.openPicker({ title, sub, items }),
      hidePicker: () => this.openPicker(null),
    };
    this.session = new PerformanceSession(host);
    this.halls = new HallConcerts(stage, this.session);
    // (a hall concert's song over: its place back in the stage's stead)
    this.session.onLeft = () => this.halls.back();
    // a show playing: the walk held busy and the keys the show's (the session asks it to leave or stay, its songs, its
    // views; walking in the crowd, the walk's movement keys)
    this.stopListening = this.session.subscribe(() => this.follow());
    stage.walk.setAct("perform", {
      // (the Unity walk's words, CampusBootstrap's Act.Perform)
      prompt: () => (this.session.venueHere() ? "Start performance" : null),
      run: () => this.session.interact(),
    });
    stage.onFrame = () => {
      // the campus's venues once the walk is in (The Buds' stage), and the hall of the place she's in
      if (!this.registered && stage.walk.status === "ready" && performance.now() >= this.retryAt) {
        this.registered = true;
        void this.registerCampus();
      }
      this.halls.keep();
      this.session.frame();
    };
    (window as unknown as { __campusShows?: CampusShows }).__campusShows = this; // for debugging in devtools
    // (degrees per canvas width, as the follow camera's drag turns it; the wheel a metre a notch)
    stage.onViewInput = (yaw, pitch, zoom) => this.session.moveView(yaw, pitch, zoom);
  }

  /** The session's layer and hold follow whether a show plays. */
  private follow() {
    const active = this.session.active;
    if (active && !this.closeLayer) {
      this.letGo = this.stage.walk.hold("performing");
      // (the show's list of songs open: its Esc, the show's keys and her steps wait; the show's layer is above the menu's)
      this.closeLayer = this.stage.walk.openLayer("show", (e) =>
        this.picker ? this.pickerKey(e) : this.session.key(e) || (this.session.walking && !this.stage.held && this.stage.moveKey(e)),
      );
    } else if (!active && this.closeLayer) {
      this.closeLayer();
      this.closeLayer = null;
      this.letGo?.();
      this.letGo = null;
    }
  }

  private openPicker(p: ShowPickerState | null) {
    this.closePicker?.();
    this.closePicker = null;
    this.picker = p;
    // open, the list has the keys (Esc closes it)
    if (p) this.closePicker = this.stage.walk.openLayer("menu", (e) => this.pickerKey(e));
    this.onPicker?.(p);
  }

  /** The open list's keys (the page's ShowPicker, while it's up): its highlight and Enter. */
  bindPickerKeys(keys: (e: KeyLike) => boolean): () => void {
    this.pickerKeys = keys;
    return () => {
      if (this.pickerKeys === keys) this.pickerKeys = null;
    };
  }

  /** A key while a list is open: the list's own (its highlight, Enter), else Esc closes it. */
  private pickerKey(e: KeyLike): boolean {
    if (this.pickerKeys?.(e)) return true;
    if (e.repeat || e.code !== "Escape") return false;
    this.openPicker(null);
    return true;
  }

  /** The Buds after Snowmelt at its stage (liveShow.ts), started from the gate road's front block of the crowd. */
  private async registerCampus() {
    const show = await budsShow(this.stage);
    if (this.disposed) return;
    if (!show) {
      this.registered = false;
      this.retryAt = performance.now() + REGISTER_RETRY_MS;
      return;
    }
    this.session.venues.add({ id: "buds", place: CAMPUS_PLACE, name: BUDS.venue, inReach: (p) => show.inReach(p), shows: [show] });
  }

  /** The list closed without a pick (a tap round it). */
  cancelPicker() {
    this.openPicker(null);
  }

  dispose() {
    this.disposed = true;
    this.halls.dispose();
    const w = window as unknown as { __campusShows?: CampusShows };
    if (w.__campusShows === this) delete w.__campusShows;
    this.session.leave();
    this.openPicker(null);
    this.stopListening();
    this.stage.walk.setAct("perform", null);
    this.stage.onFrame = undefined;
    this.stage.onViewInput = undefined;
  }
}
