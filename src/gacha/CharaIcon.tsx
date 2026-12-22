import { useState } from "react";
import { assetUrl } from "../remoteAssets";
import { memberSymbolUrl } from "../live/memberSymbols";

/** the mini face CommonCharaIcon.UpdateIconMini shows (icon_face_sd_<chara:0000>_01; scripts/export_card_icons.py) */
const faceUrl = (chara: number) => assetUrl(`/assets/gacha/icon/face/${chara}.webp`);
/** members with a mini face in the bundles (1011 Sachi has none: her MemberBadge's face stands in) */
const HAS_FACE = new Set([1021, 1022, 1023, 1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052]);

/**
 * The game's CommonCharaIcon as TrainingCharaIconListCell draws it (the Training scene's カード一覧 member column, level37;
 * UpdateIconMini 0x4B15E78 → UpdateIcon 0x4B15924 with CharaIconType.Mini): a circle (RoundModifier) of `box` units drawn
 * at `size` px, in layers from the prefab: ImageShadow (black, 2 in, a 12-unit ring with a 22-unit falloff: a soft dark
 * edge), ImageBack (white, 1 in), the face masked to the circle (ImageMask, 2 in; GetIconFaceSdAddress), and ImageFrame,
 * an 8-unit ring in the member's own colour (the CharactersRecord colour, which UpdateIcon parses onto it). The shadow is
 * opaque black (#000000FF in PetalCoinExchangeLeftSectionCell's copy) under the white back, so only its 22-unit falloff
 * shows past the back's edge: drawn as a blur of half that.
 */
export function CharaIcon({ chara, color, size, box = 256 }: {
  chara: number;
  color?: string;
  /** drawn at this many px */
  size: number;
  /** the CommonCharaIcon's own size in units (256 in the Training cell, at 0.6; 120 in the petal exchange's), which its
   * insets and 8-unit frame are in */
  box?: number;
}) {
  const k = size / box;
  const symbol = memberSymbolUrl(chara);
  // a face that doesn't load (not exported, or the export changed) falls back to the badge art too
  const [failed, setFailed] = useState(false);
  const face = HAS_FACE.has(chara) && !failed ? faceUrl(chara) : symbol;
  return (
    <span aria-hidden className="relative block shrink-0" style={{ width: size, height: size }}>
      <span className="absolute rounded-full" style={{ inset: 2 * k, boxShadow: `0 0 ${11 * k}px rgba(0,0,0,0.6)` }} />
      <span className="absolute rounded-full bg-white" style={{ inset: k }} />
      <span className="absolute overflow-hidden rounded-full" style={{ inset: 2 * k }}>
        {face && <img src={face} alt="" draggable={false} onError={() => face !== symbol && setFailed(true)} className="h-full w-full object-cover" />}
      </span>
      <span className="absolute inset-0 rounded-full" style={{ boxShadow: `inset 0 0 0 ${8 * k}px ${color ?? "#999"}` }} />
    </span>
  );
}
