/**
 * The Project SEKAI tab's costume picker (sekai.tsx loads this module on a cast member's first hover or tap): the MV
 * player's picker (CastEditor.tsx's CostumePickerDialog) with a 3D preview of the costume, built as the player builds
 * its dancers (hasuPerformer.ts's loadHasuPerformer: the same GLB, avatar, face and cloth files). The front page keeps
 * copies of those files (assetCache.ts, installRemoteAssets(true) in main.tsx), and the player reads the same versioned
 * URLs through the same copies, so a costume looked at here isn't downloaded again when the MV opens.
 */
import type { ComponentProps } from "react";
import * as THREE from "three";
import { CostumePickerDialog } from "../live/CastEditor";
import type { PreviewModel } from "../live/costumeKit";
import type { PreviewSource } from "../live/costumePreview";
import { useLiveLighting } from "../live/memberToon";
import { outfitOf } from "../live/wardrobe";
import { loadHasuPerformer } from "../mv/hasuPerformer";

/**
 * A renderer of its own for the preview (the front page has no stage to lend one), made on the first preview and kept
 * for the page's life: one WebGL context however often the picker opens.
 */
class FrontPagePreview implements PreviewSource {
  private renderer: THREE.WebGLRenderer | null = null;
  readonly lowMemory = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;

  lendRenderer(container: HTMLElement): { renderer: THREE.WebGLRenderer; release: () => void } {
    // as the MV player's renderer (MvStage), under the live viewer's light
    this.renderer ??= new THREE.WebGLRenderer({ antialias: true, stencil: true });
    const renderer = this.renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    useLiveLighting();
    const canvas = renderer.domElement;
    canvas.style.display = "block";
    canvas.style.width = canvas.style.height = "100%";
    container.appendChild(canvas);
    return {
      renderer,
      release: () => {
        canvas.remove();
        renderer.setScissorTest(false);
        renderer.autoClear = true;
      },
    };
  }

  /** A costume as the MV player builds it (the key's outfit: an MV position has no grafted head). */
  async previewModel(key: string): Promise<PreviewModel | null> {
    const costume = outfitOf(key);
    try {
      const p = await loadHasuPerformer(costume);
      return {
        model: p.model, face: p.faceJson, copyFaceBones: p.copyFaceBones, faceCostume: costume,
        subBones: p.subBones, cutouts: p.cutouts, free: () => p.dispose(),
      };
    } catch (e) {
      console.warn(`[sekai] preview ${costume}:`, e);
      return null;
    }
  }
}

let preview: FrontPagePreview | null = null;

export default function SekaiCostumePicker(props: Omit<ComponentProps<typeof CostumePickerDialog>, "stage">) {
  preview ??= new FrontPagePreview();
  return <CostumePickerDialog {...props} stage={preview} />;
}
