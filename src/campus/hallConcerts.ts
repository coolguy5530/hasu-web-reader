import type { AudienceStageJson } from "../live/audience";
import type { LiveIndex } from "../live/motion";
import { assetUrl } from "../remoteAssets";
import { LiveShow, dateOf, inReach, songJackets } from "./liveShow";
import { REACH_MARGIN, STAGE_NAMES, areaReach, concertParts, figuresReach, hallIn, shifted, type Hall, type Reach } from "./halls";
import { stageCameras } from "../live/fixedCamera";
import type { CampusStage, WalkSnapshot } from "./campusStage";
import type { PerformanceSession, Venue } from "./performance";

/** A hall whose concerts didn't load (their indexes) is tried again after this long (ms). */
const REGISTER_RETRY_MS = 30_000;

/** A JSON file fetched once a page (a hall gone into again doesn't fetch it again); null (logged) where it didn't load. */
function fetchedOnce<T>(cache: Map<string, Promise<T | null>>, key: string, url: string): Promise<T | null> {
  let p = cache.get(key);
  if (!p) {
    p = fetch(url)
      .then((r) => (r.ok ? (r.json() as Promise<T>) : Promise.reject(new Error(`${r.status}`))))
      .catch((e) => {
        console.warn(`[campus] ${url} unavailable:`, e);
        cache.delete(key); // (tried again with the hall)
        return null;
      });
    cache.set(key, p);
  }
  return p;
}
/** Each concert's index, and each crowd's layout (`3d_stage_NN_audience.json`). */
const indexes = new Map<string, Promise<LiveIndex | null>>();
const layouts = new Map<string, Promise<AudienceStageJson | null>>();

/**
 * The hall concerts on the walk (port plan item 23; the Unity walk's `HallConcerts.Register` and `CampusBootstrap`'s
 * `StartInHallVersion`, `BeginInVersion`, `VersionBack`; halls.ts has the table). In a place with a hall, its venue
 * registers on the session with every concert of the hall the store has, started from its reach. A song picked loads
 * the concert's own stage in the place's stead (CampusStage.enterConcertStage: the place's model released, the concert's
 * LiveVenue made), she where she stood, and the session begins there; when the song's over (its end, Leave, a failure)
 * the place comes back once the walk is free (leaveConcertStage), she where she stands.
 */
export class HallConcerts {
  /** The place the registration is for (done or under way), and its hall. */
  private at: string | null = null;
  private hall: Hall | null = null;
  private venue: Venue | null = null;
  private registering = false;
  /** Some of the hall's concerts didn't load: they're tried again from retryAt (performance.now()). */
  private partial = false;
  private retryAt = 0;
  /** A concert's stage stands in the place's stead and the song's over: put the place back once the walk is free. */
  private returning = false;
  private disposed = false;

  constructor(private stage: CampusStage, private session: PerformanceSession<WalkSnapshot>) {}

  /** Each frame: the place back after a concert, or the hall of the place she's in registered (again, if some failed). */
  keep() {
    const st = this.stage;
    if (st.walk.status !== "ready" || st.walk.busy) return;
    if (this.returning) {
      this.returning = false;
      if (st.onConcertStage && !this.session.active) void st.leaveConcertStage();
      return;
    }
    if (st.onConcertStage || this.registering) return;
    if (st.place === this.at) {
      // (the venue stays up meanwhile: registering it again replaces it)
      if (this.hall && this.partial && !this.session.active && performance.now() >= this.retryAt) void this.register(this.hall, st.place);
      return;
    }
    if (this.venue) this.session.venues.remove(this.venue.id);
    this.venue = null;
    this.at = st.place;
    this.hall = hallIn(st.place);
    this.partial = false;
    if (this.hall) void this.register(this.hall, st.place);
  }

  /** The song's over (the session's onLeft): the place comes back. */
  back() {
    if (this.stage.onConcertStage) this.returning = true;
  }

  private async register(hall: Hall, place: string) {
    this.registering = true;
    // (the concerts' indexes on their way while the reach's layout loads)
    for (const id of hall.lives) void fetchedOnce(indexes, id, assetUrl(`/assets/live/${id}/index.json`));
    const own = await this.reachOf(hall);
    const reach = own && shifted(own, hall.shift);
    const shows = reach ? (await Promise.all(hall.lives.map((id) => this.concert(hall, id, reach)))).filter((s): s is LiveShow => s !== null) : [];
    this.registering = false;
    if (this.disposed || this.at !== place) return;
    // (those that didn't load tried again in a while, the others meanwhile in reach; a stage without figures in front of
    // its Stand camera won't have them later)
    if (!reach && "figures" in hall.reach) console.warn(`[campus] ${hall.name}'s concerts unavailable: no audience figures before its Stand camera`);
    this.partial = reach ? shows.length < hall.lives.length : !("figures" in hall.reach);
    this.retryAt = performance.now() + REGISTER_RETRY_MS;
    if (!reach || !shows.length) return;
    const venue: Venue = {
      id: hall.id, place, name: hall.name, shows, inReach: (p) => inReach(reach, p),
      start: (show, song) => this.start(hall, venue, show as LiveShow, song),
    };
    this.venue = this.session.venues.add(venue);
    const f = (v: number) => v.toFixed(3);
    console.info(`[campus] ${hall.name}: ${shows.length} of ${hall.lives.length} concerts, reach x ${f(reach.x0)}…${f(reach.x1)}, z ${f(reach.z0)}…${f(reach.z1)} at y ${f(reach.y)}`);
  }

  /**
   * A hall's reach in its stages' space: its own, its crowd block's, or its place's figures' as loaded; null where the
   * layout didn't load or the stage has no figures in front of its Stand camera.
   */
  private async reachOf(hall: Hall): Promise<Reach | null> {
    const r = hall.reach;
    if ("crowd" in r) {
      const layout = await fetchedOnce(layouts, r.crowd, assetUrl(`/assets/live/crowd/3d_stage_${r.crowd}_audience.json`));
      return layout && areaReach(layout, r.area, REACH_MARGIN);
    }
    if ("figures" in r) {
      const stand = stageCameras(hall.place)?.stand;
      return stand ? figuresReach(this.stage.figurePositions(r.figures), stand.position[2]) : null;
    }
    return r;
  }

  /** A concert of the hall, on the stage its index names; null (logged) where it isn't in the store or is on another stage. */
  private async concert(hall: Hall, id: string, reach: Reach): Promise<LiveShow | null> {
    const base = assetUrl(`/assets/live/${id}`);
    const [index, jackets] = await Promise.all([fetchedOnce(indexes, id, `${base}/index.json`), songJackets()]);
    if (!index) return null;
    const n = index.stage?.match(/^3d_stage_(\d+)$/)?.[1];
    if (!n || !hall.stages.includes(n)) {
      console.warn(`[campus] ${id} unavailable here: its stage ${index.stage} isn't one of ${hall.name}'s`);
      return null;
    }
    const lit = hall.lit.includes(id);
    // (the version it was held in, where that says more than the picker's title)
    const subtitle = [dateOf(id), STAGE_NAMES[n] !== hall.name ? STAGE_NAMES[n] : null].filter(Boolean).join("  ·  ");
    try {
      return new LiveShow(this.stage, index, base, id, index.title, subtitle, index.title, reach, hall.crowd, { note: lit ? null : hall.note, lit, jackets });
    } catch (e) {
      console.warn(`[campus] ${id} unavailable:`, e);
      return null;
    }
  }

  /**
   * A song picked (the venue's start): its audio started in the tap (primeTrack), the concert's stage loaded, then the
   * session begins there. Always takes the song over (the room isn't the stage): while the walk is busy it's refused.
   */
  private start(hall: Hall, venue: Venue, show: LiveShow, song: number): boolean {
    const st = this.stage;
    if (st.walk.busy || st.walk.status !== "ready" || st.onConcertStage) {
      this.session.refuse(show, new Error("the walk is busy"));
      return true;
    }
    show.primeTrack(show.songs[song]);
    void st.enterConcertStage(show.index, show.liveBase, concertParts(show.lit), hall.shift).then((ok) => {
      if (this.disposed) return show.dropPrimed();
      if (!ok) {
        show.dropPrimed();
        this.session.refuse(show, new Error(`${show.index.stage} didn't load`));
        return;
      }
      // (the stage at the song's start while the show prepares, not at the walk's time)
      st.showTime = show.songs[song].start;
      if (!this.session.begin(venue, show, song)) {
        st.showTime = null;
        this.returning = true;
      }
    });
    return true;
  }

  dispose() {
    this.disposed = true;
    if (this.venue) this.session.venues.remove(this.venue.id);
    this.venue = null;
  }
}
