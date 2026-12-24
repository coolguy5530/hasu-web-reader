/** A screen of the game as scripts/export_stage_ui.py writes it (its header says what each field is). */
import type { SystemJson } from "../../../live/particles";
import type { ClipDef } from "./clip";
import type { EffectsTimelineJson } from "../../../live/timelineEffects";

export type RGBA = [number, number, number, number];
export interface SpriteDef {
  pg: number;
  xy: [number, number, number, number];
  full: [number, number];
  off: [number, number];
  b: [number, number, number, number];
  ppu: number;
  pv: [number, number];
}
export interface ImageDef {
  sp?: string | null; ty?: number; c: RGBA; fm?: number; fo?: number; fa?: number; cw?: number; pa?: 1; nc?: 1; ppu?: number;
  mat?: [string, string]; off?: 1; raw?: 1;
}
export interface TextDef {
  s: string; digits: string | null; c: RGBA; font: string; size: number; ha: number; va: number; auto: [number, number] | null; st: number;
  cs: number; ws: number; ls: number; wrap: number; ov: number; mg: number[]; tint: number;
  /** point size, scale, line height, ascent, descent, cap line, baseline, normal spacing offset */
  face: number[];
  mat: Record<string, number> | null; matc: Record<string, RGBA> | null; off?: 1; sort?: [number, number];
}
export interface LayoutDef {
  k: "H" | "V" | "G"; Padding: { m_Left: number; m_Right: number; m_Top: number; m_Bottom: number }; ChildAlignment: number; Spacing: number | number[];
  ChildForceExpandWidth?: number; ChildForceExpandHeight?: number; ChildControlWidth?: number; ChildControlHeight?: number;
  ChildScaleWidth?: number; ChildScaleHeight?: number; ReverseArrangement?: number; CellSize?: number[]; Constraint?: number; ConstraintCount?: number;
}
export interface NodeDef {
  n: string; p: number; off?: 1; l?: number; t?: [number, number, number]; s?: [number, number, number]; q?: [number, number, number, number]; r?: number[];
  img?: ImageDef; round?: number[]; txt?: TextDef; cv?: [number | null, number | null, number]; sg?: [number, number]; cg?: number;
  sr?: { sp: string | null; c: RGBA; l: number; o: number; size: number[]; dm: number; off?: 1 };
  ps?: { o: [number, number, number]; i?: number; off?: 1 }; mask?: 1 | 2; clip?: 1; lay?: LayoutDef; fit?: [number, number]; le?: number[];
  an?: string | null; sc?: number[];
}
export type Field = null | number | string | Field[] | { n: number } | { sp: string } | { digits: string } | { x: string } | { [k: string]: Field };
export interface ScriptDef { cls: string; n: number; f: Record<string, Field> | null; off?: 1 }
export interface UiSystem extends Omit<SystemJson, "path" | "pos" | "rot" | "scale" | "windows"> { awake: number; speedup: number }
export interface ScreenJson {
  nodes: NodeDef[];
  sprites: Record<string, SpriteDef>;
  digits: Record<string, { chars: { name: string; sp: string; k: number; m: [number, number, number, number, number] }[] }>;
  scripts: ScriptDef[];
  systems: UiSystem[];
  meshes: EffectsTimelineJson["meshes"];
  pages: [string, number, number][];
  /** animator controller -> its clips */
  clips: Record<string, Record<string, ClipDef>>;
}
