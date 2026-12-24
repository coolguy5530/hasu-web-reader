/** The live's picture: QuestLive.unity's 3D part (the background and the dancers for now), driven by the song's time. */
import * as THREE from "three";
import { dataUrl } from "../../remoteAssets";
import { Background } from "./background";
import { fitCamera, liveCamera } from "./camera";
import { Dancer, type Dance } from "./dance";
import { SpineMesh, loadDancer } from "./spine";

export interface StageCast {
  music: number;
  /** LiveStages.BackGroundId */
  background: number;
  /** each position's model, `<chara>_<spine id>`, in the timeline's positionId order; null: nobody there */
  models: (string | null)[];
}

export class StageView {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = liveCamera();
  private dancers: Dancer[] = [];
  private background: Background | null = null;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // the game renders in gamma space
    this.renderer.toneMapping = THREE.NoToneMapping;
  }

  async load(cast: StageCast): Promise<void> {
    const [background, dance, models] = await Promise.all([
      Background.load(cast.background),
      fetch(dataUrl(`idol-stage/dance/${cast.music}.json`)).then((r) => {
        if (!r.ok) throw new Error(`no dance for song ${cast.music}: ${r.status}`);
        return r.json() as Promise<Dance>;
      }),
      Promise.all(cast.models.map((k) => (k ? loadDancer(k) : null))),
    ]);
    this.background = background;
    this.scene.add(background.object);
    background.fit(this.camera);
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
    this.background?.fit(this.camera);
  }

  seek(t: number): void {
    for (const d of this.dancers) d.seek(t);
  }

  /** Draw song time `t`; `dt` is the time since the last picture (the background runs on its own clock). */
  render(t: number, dt = 0): void {
    this.background?.advance(dt);
    for (const d of this.dancers) d.advance(t);
    this.renderer.render(this.scene, this.camera);
  }
}
