import type { LiveIndex } from "../live/motion";
import { assetUrl } from "../remoteAssets";
import { LiveShow, dateOf, inReach } from "./liveShow";
import { STAGE_NAMES, concertParts, hallIn, shifted, type Hall } from "./halls";
import type { CampusStage, WalkSnapshot } from "./campusStage";
import type { PerformanceSession, Venue } from "./performance";

/** A hall whose concerts didn't load (their indexes) is tried again after this long (ms). */
const REGISTER_RETRY_MS = 30_000;

/** Each concert's index, fetched once a page (a hall gone into again doesn't fetch them again); null where it didn't load. */
const indexes = new Map<string, Promise<LiveIndex | null>>();
function indexOf(live: string, base: string): Promise<LiveIndex | null> {
  let p = indexes.get(live);
  if (!p) {
    p = fetch(`${base}/index.json`)
      .then((r) => (r.ok ? (r.json() as Promise<LiveIndex>) : Promise.reject(new Error(`index.json: ${r.status}`))))
      .catch((e) => {
        console.warn(`[campus] ${live} unavailable:`, e);
        indexes.delete(live); // (tried again with the hall)
        return null;
      });
    indexes.set(live, p);
  }
  return p;
}

/**
 * The hall concerts on the walk (port plan item 23; the Unity walk's `HallConcerts.Register` and `CampusBootstrap`'s
 * `StartInHallVersion`, `BeginInVersion`, `VersionBack`; halls.ts has the table). In a place with a hall, its venue
 * registers on the session with every concert of the hall the store has, started from its reach. A song picked loads
 * the concert's own stage in the place's stead (CampusStage.enterConcertStage: the place's model released, the concert's
 * LiveVenue made), she where she stood, and the session begins there; when the song's over (its end, Leave, a failure)
 * the place comes back once the walk is free (leaveConcertStage), she where she stands.
 */
export class HallConcerts {
  /** The place the registration is for (done or under way). */
  private at: string | null = null;
  private venue: Venue | null = null;
  private retryAt = 0;
  /** A concert's stage stands in the place's stead and the song's over: put the place back once the walk is free. */
  private returning = false;
  private disposed = false;

  constructor(private stage: CampusStage, private session: PerformanceSession<WalkSnapshot>) {}

  /** Each frame: the place back after a concert, or the hall of the place she's in registered. */
  keep() {
    const st = this.stage;
    if (st.walk.status !== "ready" || st.walk.busy) return;
    if (this.returning) {
      this.returning = false;
      if (st.onConcertStage && !this.session.active) void st.leaveConcertStage();
      return;
    }
    if (st.onConcertStage || st.place === this.at) return;
    if (this.venue) this.session.venues.remove(this.venue.id);
    this.venue = null;
    const hall = hallIn(st.place);
    if (hall && performance.now() < this.retryAt) return;
    this.at = st.place;
    if (hall) void this.register(hall, st.place);
  }

  /** The song's over (the session's onLeft): the place comes back. */
  back() {
    if (this.stage.onConcertStage) this.returning = true;
  }

  private async register(hall: Hall, place: string) {
    const shows = (await Promise.all(hall.lives.map((id) => this.concert(hall, id)))).filter((s): s is LiveShow => s !== null);
    if (this.disposed || this.at !== place) return;
    if (!shows.length) {
      this.at = null;
      this.retryAt = performance.now() + REGISTER_RETRY_MS;
      return;
    }
    const reach = shifted(hall.reach, hall.shift);
    const venue: Venue = {
      id: hall.id, place, name: hall.name, shows, inReach: (p) => inReach(reach, p),
      start: (show, song) => this.start(hall, venue, show as LiveShow, song),
    };
    this.venue = this.session.venues.add(venue);
    console.info(`[campus] the ${hall.name}: ${shows.length} concerts`);
  }

  /** A concert of the hall, on the stage its index names; null (logged) where it isn't in the store or is on another stage. */
  private async concert(hall: Hall, id: string): Promise<LiveShow | null> {
    const base = assetUrl(`/assets/live/${id}`);
    const index = await indexOf(id, base);
    if (!index) return null;
    const n = index.stage?.match(/^3d_stage_(\d+)$/)?.[1];
    if (!n || !hall.stages.includes(n)) {
      console.warn(`[campus] ${id} unavailable here: its stage ${index.stage} isn't a version of the ${hall.name}`);
      return null;
    }
    const lit = hall.lit.includes(id);
    const subtitle = [dateOf(id), STAGE_NAMES[n]].filter(Boolean).join("  ·  ");
    return new LiveShow(this.stage, index, base, id, index.title, subtitle, index.title, shifted(hall.reach, hall.shift), hall.crowd, {
      note: lit ? null : hall.note, lit,
    });
  }

  /**
   * A song picked (the venue's start): its audio started in the tap (primeTrack), the concert's stage loaded, then the
   * session begins there. Always takes the song over: while the walk is busy nothing plays (the room isn't the stage).
   */
  private start(hall: Hall, venue: Venue, show: LiveShow, song: number): boolean {
    const st = this.stage;
    if (st.walk.busy || st.walk.status !== "ready" || st.onConcertStage) return true;
    show.primeTrack(show.songs[song]);
    void st.enterConcertStage(show.index, show.liveBase, concertParts(show.lit), hall.shift).then((ok) => {
      if (this.disposed) return show.dropPrimed();
      if (!ok) {
        show.dropPrimed();
        this.session.refuse(show, new Error(`${show.index.stage} didn't load`));
        return;
      }
      if (!this.session.begin(venue, show, song)) this.returning = true;
    });
    return true;
  }

  dispose() {
    this.disposed = true;
    if (this.venue) this.session.venues.remove(this.venue.id);
    this.venue = null;
  }
}
