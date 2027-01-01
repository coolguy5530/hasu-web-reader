/**
 * UniRx's Subject as QuestLiveLivePresenter uses it: listeners run in the order they subscribed, over the list as it was
 * when the event fired, so one that unsubscribes during an event still gets that event.
 */
export class Subject<T = void> {
  private list: ((v: T) => void)[] = [];
  next(v: T): void {
    for (const fn of this.list) fn(v);
  }
  subscribe(fn: (v: T) => void): () => void {
    this.list = [...this.list, fn];
    return () => {
      this.list = this.list.filter((x) => x !== fn);
    };
  }
}

/** UniRx's CompositeDisposable: everything added is unsubscribed at once, and nothing is kept after that */
export class Disposables {
  private list: (() => void)[] = [];
  private done = false;
  add(off: () => void): void {
    if (this.done) off();
    else this.list.push(off);
  }
  dispose(): void {
    this.done = true;
    for (const off of this.list.splice(0)) off();
  }
}
