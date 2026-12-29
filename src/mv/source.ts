import { assetUrl } from "../remoteAssets";
import type { CameraClip, FaceClip, MotionClip, MvJson } from "./format";

const MUSCLE_SCALE = 1 / 8192;

async function fetchOk(url: string): Promise<Response> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r;
}

/** One MV's files under pjsk/mv/<id>/ (scripts/pjsk_mv_package.py), each fetched once. */
export class MvSource {
  readonly base: string;
  private cache = new Map<string, Promise<unknown>>();

  constructor(readonly id: string) {
    this.base = `/assets/pjsk/mv/${id}`;
  }

  private once<T>(key: string, load: () => Promise<T>): Promise<T> {
    let p = this.cache.get(key) as Promise<T> | undefined;
    if (!p) {
      p = load();
      p.catch(() => this.cache.delete(key)); // a failure can be retried
      this.cache.set(key, p);
    }
    return p;
  }

  meta(): Promise<MvJson> {
    return this.once("mv.json", async () => (await fetchOk(assetUrl(`${this.base}/mv.json`))).json() as Promise<MvJson>);
  }

  motion(name: string, frames: number, fps: number): Promise<MotionClip> {
    return this.once(`motion/${name}`, async () => {
      const buf = await (await fetchOk(assetUrl(`${this.base}/motion/${name}.bin`))).arrayBuffer();
      const body = new Float32Array(buf, 0, frames * 21);
      const q = new Int16Array(buf, frames * 21 * 4, frames * 95);
      const muscles = new Float32Array(q.length);
      for (let i = 0; i < q.length; i++) muscles[i] = q[i] * MUSCLE_SCALE;
      return { frames, fps, body, muscles };
    });
  }

  face(name: string, frames: number, fps: number, shapes: string[]): Promise<FaceClip> {
    return this.once(`face/${name}`, async () => {
      const buf = await (await fetchOk(assetUrl(`${this.base}/face/${name}.bin`))).arrayBuffer();
      return { frames, fps, shapes, data: new Uint8Array(buf) };
    });
  }

  camera(name: string, frames: number, fps: number): Promise<CameraClip> {
    return this.once(`camera/${name}`, async () => {
      const buf = await (await fetchOk(assetUrl(`${this.base}/camera/${name}.bin`))).arrayBuffer();
      return { frames, fps, data: new Float32Array(buf) };
    });
  }

  vocalUrl(assetbundleName: string): string {
    return assetUrl(`${this.base}/vocal/${assetbundleName}.m4a`);
  }
}
