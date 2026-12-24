/** The live's picture: QuestLive.unity's 3D part (the background, the dancers and the hearts for now), driven by the song's time. */
import * as THREE from "three";
import { dataUrl } from "../../remoteAssets";
import { Background } from "./background";
import { fitCamera, liveCamera } from "./camera";
import { Dancer, type Dance } from "./dance";
import type { Live } from "../engine/live";
import { HeartsView } from "./hearts";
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
  private hearts: HeartsView | null = null;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // the game renders in gamma space
    this.renderer.toneMapping = THREE.NoToneMapping;
  }

  async load(cast: StageCast): Promise<void> {
    const [background, hearts, dance, models] = await Promise.all([
      Background.load(cast.background),
      HeartsView.load(),
      fetch(dataUrl(`idol-stage/dance/${cast.music}.json`)).then((r) => {
        if (!r.ok) throw new Error(`no dance for song ${cast.music}: ${r.status}`);
        return r.json() as Promise<Dance>;
      }),
      Promise.all(cast.models.map((k) => (k ? loadDancer(k) : null))),
    ]);
    this.background = background;
    this.hearts = hearts;
    this.scene.add(background.object, hearts.object);
    background.fit(this.camera);
    models.forEach((m, i) => {
      if (!m) return;
      const d = new Dancer(new SpineMesh(m), dance.positions[i]);
      this.dancers.push(d);
      this.scene.add(d.object);
    });
  }

  /** Show a live as it's played. */
  bind(live: Live, onSound: (cue: string) => void = () => {}): void {
    this.hearts!.onSound = onSound;
    this.hearts!.bind(live);
  }

  resize(width: number, height: number, dpr: number): void {
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
    fitCamera(this.camera, width / height);
    this.background?.fit(this.camera);
    this.hearts?.fit(this.camera, width, height);
  }

  seek(t: number): void {
    for (const d of this.dancers) d.seek(t);
  }

  /** Move everything on by `dt`, to song time `t`. */
  advance(t: number, dt: number): void {
    this.background?.advance(dt);
    this.hearts?.update(dt);
    for (const d of this.dancers) d.advance(t);
  }

  /** Between songs: the background and the last hearts, with the dancers still. */
  idle(dt: number): void {
    this.background?.advance(dt);
    this.hearts?.update(dt);
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}
