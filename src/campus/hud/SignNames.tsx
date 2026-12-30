import { useEffect, useRef } from "react";
import * as THREE from "three";
import { pickSignNames, type CampusSign } from "./doorNames";

/** Where the names come from: the walk's camera, where she stands, the signs where she is and how near they show. */
export interface SignSource {
  camera: THREE.Camera;
  from: () => THREE.Vector3 | null;
  signs: () => readonly CampusSign[];
  reach: () => number;
}

/**
 * The door names over the walk (CampusHud's two door labels): at most one each side, moved every frame without React
 * drawing anything, each label's text and place written only when they change.
 */
export function SignNames({ source, active }: { source: SignSource; active: boolean }) {
  const labels = [useRef<HTMLSpanElement>(null), useRef<HTMLSpanElement>(null)];
  useEffect(() => {
    if (!active) {
      for (const l of labels) if (l.current) l.current.style.display = "none";
      return;
    }
    const v = new THREE.Vector3();
    const project = (x: number, y: number, z: number) => {
      v.set(x, y, z).applyMatrix4(source.camera.matrixWorldInverse);
      const ahead = -v.z; // (a camera looks down its −z)
      v.applyMatrix4(source.camera.projectionMatrix);
      return { x: (v.x + 1) / 2, y: (v.y + 1) / 2, z: ahead };
    };
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const from = source.from();
      const signs = source.signs();
      const names = from && signs.length ? pickSignNames(signs, from, project, source.reach()) : [];
      labels.forEach((ref, i) => {
        const el = ref.current;
        if (!el) return;
        const n = names[i];
        const display = n ? "" : "none";
        if (el.style.display !== display) el.style.display = display;
        if (!n) return;
        if (el.textContent !== n.name) el.textContent = n.name;
        el.style.left = `${n.left.toFixed(2)}%`;
        el.style.top = `${n.top.toFixed(2)}%`;
      });
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, active]);
  return (
    <>
      {labels.map((ref, i) => (
        <span
          key={i}
          ref={ref}
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-full bg-[#0f0f1a]/80 px-3 py-1 text-sm text-white"
          style={{ display: "none" }}
        />
      ))}
    </>
  );
}
