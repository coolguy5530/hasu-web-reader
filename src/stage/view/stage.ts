/** The live's picture: QuestLive.unity's 3D part (dancers for now), driven by the song's time. */
import * as THREE from "three";
import { dataUrl } from "../../remoteAssets";
import { fitCamera, liveCamera } from "./camera";
import { Dancer, type Dance } from "./dance";
import { SpineMesh, loadDancer } from "./spine";

export interface StageCast {
  music: number;
  /** each position's model, `<chara>_<spine id>`, in the timeline's positionId order; null: nobody there */
  models: (string | null)[];
}

export class StageView {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = liveCamera();
  private dancers: Dancer[] = [];

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // the game renders in gamma space
  }

  async load(cast: StageCast): Promise<void> {
    const [dance, models] = await Promise.all([
      fetch(dataUrl(`idol-stage/dance/${cast.music}.json`)).then((r) => {
        if (!r.ok) throw new Error(`no dance for song ${cast.music}: ${r.status}`);
        return r.json() as Promise<Dance>;
      }),
      Promise.all(cast.models.map((k) => (k ? loadDancer(k) : null))),
    ]);
    models.forEach((m, i) => {
      if (!m) return;
      const d = new Dancer(new SpineMesh(m), dance.positions[i]);
      this.dancers.push(d);
      this.scene.add(d.object);
    });
  }

  resize(width: number, height: number, dpr: number): void {
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
    fitCamera(this.camera, width / height);
  }

  seek(t: number): void {
    for (const d of this.dancers) d.seek(t);
  }

  render(t: number): void {
    for (const d of this.dancers) d.advance(t);
    this.renderer.render(this.scene, this.camera);
  }
}
