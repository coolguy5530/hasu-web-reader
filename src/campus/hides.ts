import type * as THREE from "three";

/**
 * Stage 38's renderers hidden by more than one part of the walk (the day hides the night sky, the story ground puts it away
 * under its own sky): each part holds its own hides, and a renderer shows again once no part holds it. Only what showed
 * when first hidden comes back.
 */
const holders = new WeakMap<THREE.Object3D, Set<Hides>>();
/** How many times a part that isn't a story ground's hid or showed something (hidesChanged). */
let changes = 0;

/** A count that moves whenever a part other than a story ground hides or shows something (a story ground's floor built before it showed checks it). */
export const hidesChanged = () => changes;

/** Whether `o` is hidden only by story grounds' parts (or not at all): as another story ground will find it once those go. */
export const hiddenOnlyByStory = (o: THREE.Object3D) => {
  const set = holders.get(o);
  return !!set && [...set].every((h) => h.story);
};

export class Hides {
  private held: THREE.Object3D[] = [];

  /** `story`: a story ground's (storyGround.ts), whose hides another story ground's floor looks past. */
  constructor(readonly story = false) {}

  /** Hide these (as this part's). */
  hide(objects: Iterable<THREE.Object3D>) {
    for (const o of objects) {
      const set = holders.get(o);
      if (set) {
        if (!set.has(this)) {
          set.add(this);
          this.held.push(o);
        }
        continue;
      }
      if (!o.visible) continue;
      holders.set(o, new Set([this]));
      o.visible = false;
      this.held.push(o);
      if (!this.story) changes++;
    }
  }

  /** This part's hides let go: what no other part holds shows again. */
  release() {
    for (const o of this.held) {
      const set = holders.get(o);
      if (!set) continue;
      set.delete(this);
      if (set.size) continue;
      holders.delete(o);
      o.visible = true;
      if (!this.story) changes++;
    }
    this.held = [];
  }
}
