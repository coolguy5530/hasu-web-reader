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
import { LIGHT_GLOBALS, useLiveLighting } from "../live/memberToon";
import { isTouch } from "../live/touch";
import { outfitOf } from "../live/wardrobe";
import { toonGlobals } from "../engine/gameToonMaterial";
import { loadHasuPerformer, performerPreviewModel } from "../mv/hasuPerformer";

/**
 * A renderer of its own for the preview (the front page has no stage to lend one), made when the picker opens and let go
 * when it closes, so no WebGL context stays behind on a phone browsing the page.
 */
class FrontPagePreview implements PreviewSource {
  readonly lowMemory = isTouch();

  lendRenderer(container: HTMLElement): { renderer: THREE.WebGLRenderer; release: () => void } {
    // as the MV player's renderer (MvStage), under the live viewer's light; the page's own light put back after
    const renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const light = LIGHT_GLOBALS.map((k) => (toonGlobals[k].value as THREE.Vector4).clone());
    useLiveLighting();
    const canvas = renderer.domElement;
    canvas.style.display = "block";
    canvas.style.width = canvas.style.height = "100%";
    container.appendChild(canvas);
    return {
      renderer,
      release: () => {
        canvas.remove();
        LIGHT_GLOBALS.forEach((k, i) => (toonGlobals[k].value as THREE.Vector4).copy(light[i]));
        renderer.dispose();
        renderer.forceContextLoss();
      },
    };
  }

  /** A costume as the MV player builds it (the key's outfit: an MV position has no grafted head). */
  async previewModel(key: string): Promise<PreviewModel | null> {
    const costume = outfitOf(key);
    try {
      return performerPreviewModel(await loadHasuPerformer(costume), costume);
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
