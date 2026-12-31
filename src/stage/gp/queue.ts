/**
 * Grand Prix runs that didn't reach the service as they ended (no connection, or the service down: #672), kept in this browser's or app's
 * storage and sent once it answers again: a rehearsal (its clears open the next stage) or a counted run's finish (the service takes it
 * within 3 hours of its start). Kept per player, oldest first, sent in order. No DOM besides the storage it's given.
 */
export interface Queued {
  kind: "rehearsal" | "finish";
  /** the player it's for: sent only while they're signed in */
  user: string;
  at: number;
  /** the request's body, as gp/api.ts sends it */
  body: Record<string, unknown>;
}
/** what a send came to: in (or refused for good: the Grand Prix is over, the run already in), or no answer (kept for the next try) */
export type Sent = "sent" | "refused" | "offline";

const KEY = "stage-gp-queued";
/** at most this many kept (a run's record is 15–50 KB), and none older than a week */
export const QUEUE_MAX = 20;
const QUEUE_DAYS = 7;

export function createQueue(storage: Pick<Storage, "getItem" | "setItem">, clock = () => Date.now()) {
  const read = (): Queued[] => {
    try {
      const all = JSON.parse(storage.getItem(KEY) ?? "[]") as Queued[];
      return all.filter((q) => clock() - q.at < QUEUE_DAYS * 86_400_000);
    } catch {
      return [];
    }
  };
  const write = (all: Queued[]) => {
    try {
      storage.setItem(KEY, JSON.stringify(all.slice(-QUEUE_MAX)));
    } catch {
      // (storage full: the oldest go first next time)
      storage.setItem(KEY, JSON.stringify(all.slice(-Math.ceil(QUEUE_MAX / 2))));
    }
  };
  let flushing: Promise<{ sent: number; refused: number; left: number }> | null = null;
  return {
    /** the runs waiting for a player */
    waiting: (user: string) => read().filter((q) => q.user === user).length,
    add(q: Omit<Queued, "at">): void {
      write([...read(), { ...q, at: clock() }]);
    },
    /** Sends a player's runs in order, stopping at the first that gets no answer; one flush at a time */
    flush(user: string, send: (q: Queued) => Promise<Sent>): Promise<{ sent: number; refused: number; left: number }> {
      flushing ??= (async () => {
        let sent = 0;
        let refused = 0;
        for (const q of read().filter((x) => x.user === user)) {
          const r = await send(q).catch((): Sent => "offline");
          if (r === "offline") break;
          r === "sent" ? sent++ : refused++;
          write(read().filter((x) => x.at !== q.at || x.user !== q.user));
        }
        return { sent, refused, left: read().filter((x) => x.user === user).length };
      })().finally(() => (flushing = null));
      return flushing;
    },
  };
}
