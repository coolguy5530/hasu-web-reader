/**
 * Shows watched where they stand, on the campus walk (port plan item 12, docs/campus.md "Shows"): the Unity walk's
 * `PerformanceSession`, `PerformanceShow` (`IPerformanceShow`, `PerformanceSong`, `ViewAdjust`, `ViewLimits`) and
 * `PerformanceVenues` (hasu-campus `Assets/Campus/Scripts/`). No three.js or DOM here, so it's tested on its own
 * (performance.test.mjs): the stage is the host (`PerformanceHost`), a show draws itself (`PerformanceShow`), and the
 * page reads the session for its picker and concert bar.
 *
 * At a venue in reach, E (the walk's "perform" act) starts its show, or a picker first where the venue has several
 * shows or the show several songs. The walk is locked (the follow camera off, her held, and hidden where the show
 * asks; the show's performers' walking copies hidden), the song's track is the clock,
 * the show draws, and the audience may drag or scroll the view within the show's limits, eased back onto the show's
 * shot 1.5 s after they let go where the show says so. A walkable show starts with the audience walking in the crowd
 * (the follow camera and her steps, her shown: the user, 2026-12-29), and G, or V, takes them to the show's camera and
 * G back. The song's end or a failure give the walk back as it was (the camera, her place and pose, her outfit, the
 * members); Leave and Esc ask first (Enter or Leave to go, Esc or Stay to play on). Replay and Next song keep the walk
 * locked, and so does a song picked from the show's list (L, Songs). The crowd stays as her toggle has it (off by
 * default): B, or the bar's Crowd where the show has one, switches it (the user, 2026-12-30).
 */

/** One song of a show (a stretch of its track): the picker lists them; the concert bar shows the one playing. */
export interface PerformanceSong {
  title: string;
  /** Under the title (the concert and its date, say), or null. */
  subtitle: string | null;
  /** Its Japanese title where it differs (the picker's line under the title), or null. */
  ja?: string | null;
  /** Its jacket (the game's JacketId: live/jacket/<id>.webp), or null where the game's song table has none. */
  jacket?: string | null;
  /** A chip under the bar and in the picker ("No song lighting in the data"), or null. */
  note: string | null;
  /** Where the song starts in the show's track (s), and how long it is (0: to the end of the track). */
  start: number;
  length: number;
  /** The bar's chip at a time in the song (s): its note, or another while it lasts ("No recording here"). */
  noteAt?(seconds: number): string | null;
}

/** The note while the recording has nothing (its gaps: the performers hold their last frame). */
export const NO_RECORDING = "No recording here";

/**
 * The audience's drag and scroll on top of the show's own shot, already eased back towards it; which of the show's
 * views they picked; and whether they're walking in the crowd instead (the walk's follow camera has the view then).
 */
export interface ViewAdjust {
  yaw: number;
  pitch: number;
  distance: number;
  view: number;
  walking: boolean;
}

/**
 * How far the audience may turn (±yaw), tilt and pull the view (degrees, metres: what the show makes of them), and
 * whether their adjustment eases back onto the show's shot after they let go, or stays (the game's fixed Fes×LIVE
 * cameras keep the angle they're given).
 */
export interface ViewLimits {
  yaw: number;
  pitchMin: number;
  pitchMax: number;
  distanceMin: number;
  distanceMax: number;
  easeBack: boolean;
}

/** A song's clock: where it is (s) and how long it is (0 while its file loads, which holds the clock too). */
export interface PerformanceTrack {
  read(): { seconds: number; duration: number };
  dispose(): void;
}

/**
 * What a show brings to the session: its songs, how to open a song's track, what it draws and where the camera goes,
 * what to hide on the living campus while it plays, and what to undo when it's left. A show that must load (performers,
 * the recording) starts it in begin and says so with `preparing`: the clock waits meanwhile, up to PREPARE_TIMEOUT_S.
 */
export interface PerformanceShow {
  readonly title: string;
  readonly subtitle: string | null;
  readonly songs: readonly PerformanceSong[];
  /** Members (character ids) whose walking copies the campus hides during a song (its performers). */
  hiddenMembers(song: PerformanceSong): readonly number[];
  /** Whether the venue has a crowd to show while it plays (the bar's Crowd button, B). */
  readonly crowd: boolean;
  readonly preparing: boolean;
  /** The words in the middle of the screen while it prepares (a download's progress), or null for "Getting ready…". */
  readonly progress?: string | null;
  readonly limits: ViewLimits;
  /** The show's views to cycle (V and the bar's button), or none. */
  readonly views: readonly string[];
  /** Whether the audience may leave the show's camera to walk in the crowd (G and the bar's button). */
  readonly walkable: boolean;
  /** Whether she's hidden while she watches from the show's camera, or stays where she stands, one of the crowd. */
  readonly hidesPlayer: boolean;
  /** The song's clock. Throws if it can't. */
  openTrack(song: PerformanceSong): PerformanceTrack;
  /** Build what the song shows, once the walk is locked. */
  begin(song: PerformanceSong): void;
  /** Each frame: the camera at this time in the song, with the audience's adjustment, and what it shows. Throws if it failed. */
  draw(seconds: number, view: ViewAdjust): void;
  /** The song's over (its end, Replay, Next song, Leave or a failure): take down what begin built. */
  end(): void;
  /** Leaving the show: free what it loaded and put the venue back as it was. */
  unload(): void;
  /** The words shown for 4 s when it fails. */
  describe(error: unknown): string;
  /** Its audio hasn't started for a while (a slow link), and playing on without sound: the bar offers it. */
  readonly slowAudio?: boolean;
  withoutSound?(): void;
}

/** A show or song in the picker (CampusMenu.Item). */
export interface PickerItem {
  label: string;
  /** The line under it: a song's Japanese title, a show's date. */
  sub: string | null;
  /** A song's length (m:ss), or a show's count of songs. */
  length?: string | null;
  chip: string | null;
  /** A song's jacket (PerformanceSong.jacket): null, its title on the tile. Absent for a show. */
  jacket?: string | null;
  /** A show's songs' jackets, in order (its tile). */
  jackets?: (string | null)[];
  /** The song playing now (a show's list opened while it plays). */
  current?: boolean;
  pick: () => void;
}

/** What the session needs from the walk (CampusStage; a test's stand-in). `P` is the walk's own saved state. */
export interface PerformanceHost<P = unknown> {
  /** The place she's in, and where she stands in it (null: no player). */
  readonly place: string;
  playerAt(): { x: number; y: number; z: number } | null;
  /** Something else has the walk now (loading, a talk, a menu, the map, a minigame): no show starts. */
  readonly blocked: boolean;
  /** Whether the walk's follow camera has the view, and whether she's held in place (no steps). */
  followEnabled: boolean;
  held: boolean;
  /** No stride left over from walking when she's held. */
  standStill(): void;
  /** Her model hidden or shown (only while she watches from a show's camera that hides her). */
  setPlayerHidden(hidden: boolean): void;
  /** The walk as it is (her place and facing, the follow camera's angle, the camera's pose and lens), and putting it back. */
  saveWalk(): P;
  restoreWalk(saved: P, opts: { place: boolean }): void;
  /** Her costume, and putting her back in one. */
  readonly outfit: string | null;
  wear(costume: string): void;
  /** The campus's members: hide these ones' walking copies (also any built while they're hidden), show them again. */
  hideMembers(cids: readonly number[]): void;
  showMembers(): void;
  /** The crowd's toggle (the walk's, B), and switching it. */
  readonly crowdOn: boolean;
  setCrowd(on: boolean): void;
  /** A list to pick from (a line under its title: the show's), and closing it. */
  showPicker(title: string, items: PickerItem[], sub?: string | null): void;
  hidePicker(): void;
}

/** A venue: a place, a volume she must stand in, and its shows (PerformanceVenues.Venue). */
export interface Venue {
  id: string;
  place: string;
  name: string;
  inReach(at: { x: number; y: number; z: number }): boolean;
  shows: PerformanceShow[];
  /** How a song picked here starts where the session's own begin isn't enough: true if it took the song over. */
  start?: (show: PerformanceShow, song: number) => boolean;
  /** Whether what the venue belongs to (its stage) is still there: once it's gone, the venue is out of reach. */
  alive?: () => boolean;
}

/** Where shows can start: a place registers its venues when it loads, and they go when it's unloaded. */
export class PerformanceVenues {
  private venues: Venue[] = [];

  get all(): readonly Venue[] {
    return this.venues;
  }

  add(venue: Venue): Venue {
    this.remove(venue.id);
    this.venues.push(venue);
    return venue;
  }

  remove(id: string) {
    this.venues = this.venues.filter((v) => v.id !== id);
  }

  /** Every venue of a place (it's being unloaded). */
  removePlace(place: string) {
    this.venues = this.venues.filter((v) => v.place !== place);
  }

  /** The venue in reach of a point in a place (with a show that has songs), or null. */
  at(place: string, at: { x: number; y: number; z: number }): Venue | null {
    for (const v of this.venues) {
      if (v.place === place && (v.alive?.() ?? true) && v.shows.some((s) => s.songs.length > 0) && v.inReach(at)) return v;
    }
    return null;
  }
}

/** How long a show may prepare (s) before it counts as failed (counted from its last change of progress words). */
export const PREPARE_TIMEOUT_S = 120;
/** How long a failure's words stay up (s). */
const ERROR_S = 4;
/** After letting go, the audience's adjustment holds this long (s), then eases back onto the show's shot over as long again. */
const EASE_HOLD_S = 1.5;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Unity's Mathf.SmoothStep(from, to, t). */
const smoothStep = (from: number, to: number, t: number) => {
  t = clamp(t, 0, 1);
  t = -2 * t * t * t + 3 * t * t;
  return to * t + from * (1 - t);
};

/** A key, as the walk's layers hand them out (walkState.ts KeyLike). */
export interface SessionKey {
  code: string;
  repeat?: boolean;
}

export class PerformanceSession<P = unknown> {
  readonly venues = new PerformanceVenues();
  show: PerformanceShow | null = null;
  venue: Venue | null = null;
  songIndex = 0;
  viewIndex = 0;
  /** Walking in the crowd now (the walk's camera and steps). */
  walking = false;
  /** Leave asked for (Esc, the bar's Leave): the bar asks first, and the show's keys wait meanwhile. */
  confirmingLeave = false;
  seconds = 0;
  duration = 0;
  /** The show the error is about. */
  failedShow: PerformanceShow | null = null;
  /** Who's told when something the page shows changes (the bar, the error, a show starting or ending). */
  private listeners = new Set<() => void>();
  /** A song is about to be built and drawn (each song of a show). */
  onStarting?: (show: PerformanceShow) => void;
  /** The walk is given back (the song's end, Leave, a failure). */
  onLeft?: () => void;

  private track: PerformanceTrack | null = null;
  private preparingSince = -1;
  private lastStatus: string | null = null;
  private saved: P | null = null;
  private followWas = false;
  private heldWas = false;
  private outfitWas: string | null = null;
  private walked = false;
  private playerHidden = false;
  private turn = 0;
  private tilt = 0;
  private zoom = 0;
  private lastInput = 0;
  private message: string | null = null;
  private errorUntil = 0;

  private host: PerformanceHost<P>;
  /** Real time (s): the prepare timeout and the error's 4 s (performance.now() / 1000 on the page). */
  private now: () => number;

  constructor(host: PerformanceHost<P>, now: () => number = () => performance.now() / 1000) {
    this.host = host;
    this.now = now;
  }

  /** Be told when something the page shows changes; returns the way to stop. */
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed() {
    for (const fn of this.listeners) fn();
  }

  get active(): boolean {
    return this.track !== null;
  }

  get song(): PerformanceSong | null {
    return this.show ? this.show.songs[this.songIndex] : null;
  }

  /** The concert bar's words: the song's title (else the show's), its subtitle and its note. */
  get title(): string | null {
    return this.song?.title ?? this.show?.title ?? null;
  }

  get subtitle(): string | null {
    return this.song?.subtitle ?? null;
  }

  get note(): string | null {
    const s = this.song;
    return s ? (s.noteAt ? s.noteAt(this.seconds) : s.note) : null;
  }

  /** The words in the middle of the screen while the show prepares (its own, else null for "Getting ready…"). */
  get prepareStatus(): string | null {
    return this.active ? (this.show!.progress ?? null) : null;
  }

  get preparing(): boolean {
    return this.active && this.show!.preparing;
  }

  get hasNextSong(): boolean {
    return this.active && this.songIndex + 1 < this.show!.songs.length;
  }

  /** Replay and Next song are offered (the bar's buttons, R and N) where the show has more than one song. */
  get offersSongs(): boolean {
    return this.active && this.show!.songs.length > 1;
  }

  get viewName(): string | null {
    return this.active && this.show!.views.length > 0 ? this.show!.views[this.viewIndex] : null;
  }

  /** The song's audio is slow to start: the bar offers to play on without sound (playWithoutSound). */
  get slowAudio(): boolean {
    return this.active && !!this.show!.slowAudio;
  }

  playWithoutSound() {
    if (this.active) this.show!.withoutSound?.();
  }

  get offersViews(): boolean {
    return this.active && this.show!.views.length > 1;
  }

  get canWalk(): boolean {
    return this.active && this.show!.walkable;
  }

  /** The failure's words, for 4 s after it. */
  get error(): string | null {
    return this.now() < this.errorUntil ? this.message : null;
  }

  /** The venue she can start a show at now, or null (none in reach, a show on, the walk busy). */
  venueHere(): Venue | null {
    const at = this.host.playerAt();
    if (this.active || this.host.blocked || !at) return null;
    return this.venues.at(this.host.place, at);
  }

  /** E at a venue: its show, or the picker of its shows or songs. True if it did something. */
  interact(): boolean {
    const venue = this.venueHere();
    if (!venue) return false;
    const shows = venue.shows.filter((s) => s.songs.length > 0);
    if (shows.length > 1) {
      this.host.showPicker(venue.name, shows.map((s) => ({
        label: s.title,
        sub: s.subtitle,
        length: s.songs.length === 1 ? "1 song" : `${s.songs.length} songs`,
        chip: null,
        jackets: s.songs.map((song) => song.jacket ?? null),
        pick: () => this.pickShow(venue, s),
      })));
      return true;
    }
    return this.pickShow(venue, shows[0]);
  }

  private pickShow(venue: Venue, show: PerformanceShow): boolean {
    if (show.songs.length === 1) {
      this.host.hidePicker();
      return this.startPicked(venue, show, 0);
    }
    this.host.showPicker(show.title, this.songItems(show, -1, (i) => this.startPicked(venue, show, i)), show.subtitle);
    return true;
  }

  /** A show's songs in the picker, with their Japanese titles, jackets, lengths and notes; a pick closes it first. */
  private songItems(show: PerformanceShow, current: number, pick: (song: number) => unknown): PickerItem[] {
    return show.songs.map((song, i) => {
      const length = song.length > 0 ? `${Math.floor(song.length / 60)}:${String(Math.floor(song.length % 60)).padStart(2, "0")}` : null;
      return {
        label: song.title,
        sub: song.ja ?? null,
        length,
        jacket: song.jacket ?? null,
        chip: song.note,
        current: i === current,
        pick: () => {
          this.host.hidePicker();
          pick(i);
        },
      };
    });
  }

  /** A song picked at a venue: the venue's own way to start it, if it has one, else begin. */
  private startPicked(venue: Venue, show: PerformanceShow, song: number): boolean {
    return (venue.start?.(show, song) ?? false) || this.begin(venue, show, song);
  }

  /** A song that won't start (its audio missing, say): the error shown for 4 s, the walk untouched. */
  refuse(show: PerformanceShow, error: unknown) {
    if (this.active) return;
    this.fail(show, error);
  }

  /** Start a song of a show: false (and the error shown) if it couldn't. */
  begin(venue: Venue, show: PerformanceShow, song: number): boolean {
    if (this.active) return false;
    this.errorUntil = 0;
    this.failedShow = null;
    try {
      this.saved = this.host.saveWalk();
      this.followWas = this.host.followEnabled;
      this.heldWas = this.host.held;
      this.outfitWas = this.host.outfit;
      this.track = show.openTrack(show.songs[song]);
      this.show = show;
      this.venue = venue;
      this.songIndex = song;
      this.viewIndex = 0;
      // a walkable show starts with her walking in the crowd (the user, 2026-12-29), so the walk isn't locked and the
      // show's first draw already leaves the camera to the follow camera
      this.walking = this.walked = show.walkable;
      this.host.followEnabled = this.walking;
      if (!this.walking) this.host.standStill();
      this.host.held = !this.walking;
      if (!this.walking && show.hidesPlayer) this.setPlayerHidden(true);
      this.startSong();
      this.changed();
      return true;
    } catch (e) {
      this.fail(show, e);
      return false;
    }
  }

  /** The song's performers hidden, the audience's adjustment cleared, the show built and drawn at its start. */
  private startSong() {
    const show = this.show!;
    this.host.showMembers();
    const members = show.hiddenMembers(this.song!);
    if (members.length) this.host.hideMembers(members);
    this.turn = this.tilt = this.zoom = 0;
    this.preparingSince = -1;
    this.onStarting?.(show);
    show.begin(this.song!);
    this.view();
  }

  /** The song again from its start. */
  replay(): boolean {
    return this.active && this.play(this.songIndex);
  }

  /** The show's next song (none after its last). */
  nextSong(): boolean {
    return this.hasNextSong && this.play(this.songIndex + 1);
  }

  /** The show's songs to pick from while it plays (L, the bar's Songs): the one picked plays from its start. */
  openSongs(): boolean {
    if (!this.offersSongs || this.confirmingLeave) return false;
    const show = this.show!;
    this.host.showPicker(show.title, this.songItems(show, this.songIndex, (i) => this.show === show && this.play(i)), show.subtitle);
    return true;
  }

  /** The bar's Crowd (B) where the show has a crowd. */
  get offersCrowd(): boolean {
    return this.active && this.show!.crowd;
  }

  get crowdOn(): boolean {
    return this.host.crowdOn;
  }

  /** The crowd on or off (the walk's toggle: it stays so after the show). */
  toggleCrowd(): boolean {
    if (!this.offersCrowd) return false;
    this.host.setCrowd(!this.host.crowdOn);
    this.changed();
    return true;
  }

  private play(song: number): boolean {
    const show = this.show!;
    try {
      const next = show.openTrack(show.songs[song]);
      this.track!.dispose();
      this.track = next;
      this.seconds = this.duration = 0;
      endSong(show);
      this.songIndex = song;
      this.startSong();
      this.changed();
      return true;
    } catch (e) {
      this.fail(show, e);
      return false;
    }
  }

  /** The show's keys (the walk's "show" layer): Enter / Esc while asking, else Esc, L, R, N, B, V, G. True if it used one. */
  key(e: SessionKey): boolean {
    if (!this.active || e.repeat) return false;
    if (this.confirmingLeave) {
      if (e.code === "Enter" || e.code === "NumpadEnter") this.leave();
      else if (e.code === "Escape") this.stayOn();
      else return false;
      return true;
    }
    if (e.code === "Escape") this.askLeave();
    else if (this.offersSongs && e.code === "KeyL") this.openSongs();
    else if (this.offersSongs && e.code === "KeyR") this.replay();
    else if (this.offersSongs && e.code === "KeyN") this.nextSong();
    else if (this.offersCrowd && e.code === "KeyB") this.toggleCrowd();
    else if (this.offersViews && e.code === "KeyV") this.nextView();
    else if (this.canWalk && e.code === "KeyG") this.setWalking(!this.walking);
    else return false;
    return true;
  }

  /** Ask before leaving (Esc, the bar's Leave): leave goes, stayOn plays on. Walking, her steps are held meanwhile. */
  askLeave() {
    if (!this.active || this.confirmingLeave) return;
    this.confirmingLeave = true;
    if (this.walking) {
      this.host.standStill();
      this.host.held = true;
    }
    this.changed();
  }

  stayOn() {
    if (!this.confirmingLeave) return;
    this.confirmingLeave = false;
    if (this.walking) this.host.held = false;
    this.changed();
  }

  /** The show's next view; walking in the crowd, back to the view she left. */
  nextView(): boolean {
    if (!this.offersViews) return false;
    if (this.walking) return this.setWalking(false);
    this.viewIndex = (this.viewIndex + 1) % this.show!.views.length;
    this.turn = this.tilt = this.zoom = 0;
    this.changed();
    return true;
  }

  /** Walk in the crowd (the walk's follow camera and steps, her shown), or back to the show's camera. */
  setWalking(on: boolean): boolean {
    if (on && !this.canWalk) return false;
    if (!this.active || on === this.walking) return this.active;
    this.walking = on;
    this.turn = this.tilt = this.zoom = 0;
    if (on) {
      this.walked = true;
      this.host.followEnabled = true;
      this.host.held = false;
      this.setPlayerHidden(false);
    } else {
      this.host.standStill();
      this.host.held = true;
      this.host.followEnabled = false;
      this.setPlayerHidden(this.show!.hidesPlayer);
    }
    this.changed();
    return true;
  }

  private setPlayerHidden(hidden: boolean) {
    if (hidden === this.playerHidden) return;
    this.playerHidden = hidden;
    this.host.setPlayerHidden(hidden);
  }

  /**
   * Each frame, after the walk has moved: the song's clock and the show drawn (while it prepares the clock waits, not for
   * ever: PREPARE_TIMEOUT_S from its last change of progress words). The song's end gives the walk back.
   */
  frame() {
    if (!this.active) return;
    const show = this.show!;
    if (show.preparing) {
      const status = this.prepareStatus;
      if (status !== this.lastStatus) {
        this.lastStatus = status;
        this.preparingSince = -1;
        this.changed();
      }
      if (this.preparingSince < 0) this.preparingSince = this.now();
      else if (this.now() - this.preparingSince > PREPARE_TIMEOUT_S) this.fail(show, new Error("The show took too long to load"));
      return;
    }
    try {
      const { seconds, duration } = this.track!.read();
      this.seconds = seconds;
      this.duration = duration;
      if (duration > 0 && seconds >= duration) {
        this.leave();
        return;
      }
      this.view();
    } catch (e) {
      this.fail(show, e);
    }
  }

  /** The audience's drag (degrees) and scroll (metres), within the show's limits; walking, the follow camera has them. */
  moveView(yawDegrees: number, pitchDegrees: number, distance: number) {
    if (!this.active || this.walking) return;
    const limits = this.show!.limits;
    const weight = this.inputWeight;
    this.turn = clamp(this.turn * weight + yawDegrees, -limits.yaw, limits.yaw);
    this.tilt = clamp(this.tilt * weight + pitchDegrees, limits.pitchMin, limits.pitchMax);
    this.zoom = clamp(this.zoom * weight + distance, limits.distanceMin, limits.distanceMax);
    this.lastInput = this.seconds;
  }

  /** The audience's adjustment kept while they move it, then eased back onto the song (where the show's view does). */
  private get inputWeight(): number {
    return this.show && !this.show.limits.easeBack ? 1 : smoothStep(1, 0, (this.seconds - this.lastInput - EASE_HOLD_S) / EASE_HOLD_S);
  }

  private view() {
    const w = this.inputWeight;
    this.show!.draw(this.seconds, { yaw: this.turn * w, pitch: this.tilt * w, distance: this.zoom * w, view: this.viewIndex, walking: this.walking });
  }

  private fail(show: PerformanceShow | null, e: unknown) {
    console.warn(`[campus] performance ${show?.title}:`, e);
    this.leave();
    let words: string | null = null;
    try {
      words = show?.describe(e) ?? null;
    } catch (d) {
      console.warn("[campus]", d);
    }
    this.message = words ?? "Couldn’t play the performance.";
    this.failedShow = show;
    this.errorUntil = this.now() + ERROR_S;
    this.changed();
  }

  /** Back to the walk as it was. */
  leave() {
    if (!this.active) return;
    this.track!.dispose();
    this.track = null;
    const show = this.show!;
    this.walking = this.confirmingLeave = false;
    this.show = null;
    this.venue = null;
    endSong(show);
    try {
      show.unload();
    } catch (e) {
      console.warn("[campus] unloading the show:", e);
    }
    this.setPlayerHidden(false);
    const host = this.host;
    // (the show's list of songs, if it's open)
    host.hidePicker();
    host.showMembers();
    host.followEnabled = this.followWas;
    host.held = this.heldWas;
    // the camera as it was, and where she stood if she walked in the crowd
    if (this.saved !== null) host.restoreWalk(this.saved, { place: this.walked });
    if (this.outfitWas !== null && host.outfit !== this.outfitWas) host.wear(this.outfitWas);
    this.saved = null;
    this.walked = false;
    this.seconds = this.duration = 0;
    this.changed();
    try {
      this.onLeft?.();
    } catch (e) {
      console.warn("[campus] after the show:", e);
    }
  }
}

/** (a song that fails to come down is logged, not ended twice: the walk still comes back) */
function endSong(show: PerformanceShow) {
  try {
    show.end();
  } catch (e) {
    console.warn("[campus] ending the song:", e);
  }
}
