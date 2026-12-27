/**
 * The result's play report (TPopupPlayReport, BindUI 0x42D4DAC): the LOVE and the mood over the song, where its sections began and
 * the center's special appeal was used, and each member's cards with how often they were used (CharacterPanel.Initialize 0x42DCACC).
 * Its rows are the PlayReportScrollView's cells as a scroll at its top lays them out. Client 5.1.0.
 */
import type * as THREE from "three";
import { FRIEND } from "../../engine/data";
import type { Live } from "../../engine/live";
import type { ReportMember } from "../../engine/report";
import { en } from "../../english";
import type { Batch } from "./batch";
import type { CardPictures } from "./cards";
import { faceOf, showCard } from "./hand";
import type { Picture } from "./pictures";
import type { Screen, UiNode } from "./screen";

/** PlayReportModel's SCORE_GRAPH_COLOR and MOOD_GRAPH_COLOR (InitAsync 0x42D4C44), and what BindUI colours a section's line */
const SCORE_LINE = [1, 0.545098, 0.568627, 1];
const MOOD_LINE = [0.996078, 0.835294, 0.27451, 1];
const SECTION_LINE = [1, 0, 1, 1];
/** LOVE_LABEL_MARGIN, POPUP_HEIGHT_MARGIN, and GameDefine.PortraitReferenceResolution's height */
const LOVE_MARGIN = 25;
const HEIGHT_MARGIN = 30;
const SCREEN_HEIGHT = 1920;
/** members from here are a free place or the lent card (CharacterPanel.Initialize) */
const FREE = 9001;
/** the one BindUI leaves out */
const LEFT_OUT = 99999;

type Point = [number, number];
type Looks = Record<"frame" | "body" | "main" | "side" | "icon" | "name", string | null>;

/** Tecotec.QuestLive.LineRenderer.PopulateMesh (0x428D110): points from 0 to 1 over the node, a quad `width` across along each
 *  segment (CreateLineSegment) and at each joint two triangles from the joint to the ends' corners, one on each side */
function drawLine(batch: Batch, white: THREE.Texture, node: UiNode, points: Point[], width: number, color: number[]): void {
  const [px, py] = node.pivot;
  const at = ([x, y]: Point): Point => [(x - px) * node.width, (y - py) * node.height];
  const c = [color[0], color[1], color[2], color[3] * node.opacity];
  const quads: Point[][] = [];
  for (let i = 1; i < points.length; i++) {
    const [s, e] = [at(points[i - 1]), at(points[i])];
    const d = Math.hypot(e[0] - s[0], e[1] - s[1]);
    const [nx, ny] = d > 1e-5 ? [((s[1] - e[1]) / d) * (width / 2), ((e[0] - s[0]) / d) * (width / 2)] : [0, 0];
    quads.push([[s[0] - nx, s[1] - ny], [s[0] + nx, s[1] + ny], [e[0] + nx, e[1] + ny], [e[0] - nx, e[1] - ny]]);
  }
  const put = (q: Point[]) => batch.shape(q.map(([x, y], k) => [x, y, k === 1 || k === 2 ? 1 : 0, k > 1 ? 1 : 0]), node.m, c, white);
  quads.forEach((q, i) => {
    put(q);
    const next = quads[i + 1];
    if (!next) return;
    const joint: Point = [(q[2][0] + q[3][0]) / 2, (q[2][1] + q[3][1]) / 2];
    put([q[2], next[1], joint, joint]);
    put([q[3], next[0], joint, joint]);
  });
}

/** GraphUtility.Scale: a point from its graph's range to 0..1 (a graph without a range has its points at 0) */
const scale = (p: Point, min: Point, max: Point): Point => [max[0] > min[0] ? (p[0] - min[0]) / (max[0] - min[0]) : 0, max[1] > min[1] ? (p[1] - min[1]) / (max[1] - min[1]) : 0];

export class Report {
  readonly root: UiNode;
  readonly ok: UiNode;
  /** the rows' window and what scrolls in it */
  readonly window: UiNode;
  readonly content: UiNode;
  /** how long the rows are, for the scroll */
  long = 0;
  private score: Point[] = [];
  private mood: Point[] = [];
  private readonly sections: UiNode[] = [];

  constructor(readonly screen: Screen, private readonly pictures: CardPictures) {
    const p = screen.script("TPopupPlayReport");
    this.root = p.node;
    this.ok = p.to("okBtn");
    const list = screen.script("PlayReportScrollView");
    this.window = list.to("cellContainer").parent!;
    this.content = list.to("cellContainer");
    const graph = (field: string, color: number[], points: () => Point[]) => {
      const g = p.to(field);
      const width = screen.scripts(field === "scoreGraph" ? "ScoreLineGraph" : "MoodLineGraph")[0].num("lineWidth");
      screen.paint.set(g, (batch, n) => drawLine(batch, screen.white, n, points(), width, color));
    };
    graph("scoreGraph", SCORE_LINE, () => this.score);
    graph("moodGraph", MOOD_LINE, () => this.mood);
  }

  /** what the members' rows are drawn with, fetched before they're shown */
  async prepare(live: Live): Promise<void> {
    const names = live.playReport.members.flatMap((m) => Object.values(this.looks(m)).filter((n): n is string => !!n));
    await this.pictures.readyReport([...new Set(names)]);
  }

  /** BindUI: a member's frame, its main card's cut-out (GetImageDeckFrameCharaAddress, by the series), main and side marks, icon and
   *  name; a free place without a main card has the free frame, side mark and icon */
  private looks(m: ReportMember): Looks {
    const main = m.cards[0]?.def;
    if (!main && m.chara >= FREE)
      return { frame: "frame/image_deck_frame_panel_base_free", body: null, main: null, side: "frame/image_deck_frame_side_free", icon: "frame/image_deck_frame_icon_free_01", name: null };
    const f = (kind: string) => `frame/image_deck_frame_${kind}_${String(m.chara).padStart(4, "0")}`;
    return { frame: f("panel_base"), body: main ? `chara/${main.series}` : null, main: f("main"), side: f("side"), icon: f("icon"), name: f("name") };
  }

  fill(live: Live): void {
    const { screen } = this;
    const p = screen.script("TPopupPlayReport");
    const report = live.playReport;

    // the rows: the deck's members, three to a row from the top (FancyGridView), and the popup as tall as they need, the screen's
    // height less POPUP_HEIGHT_MARGIN at the most (GetEstimatedHeight, SetSizeWithCurrentAnchors)
    const list = screen.script("PlayReportScrollView");
    const [cw, ch] = list.raw("cellSize") as number[];
    const [spacing, across, perRow] = [list.num("spacing"), list.num("startAxisSpacing"), list.num("startAxisCellCount")];
    const members = report.members.filter((m) => m.chara !== LEFT_OUT);
    const rows = Math.ceil(members.length / perRow);
    const tall = rows * (ch + spacing) - spacing + list.num("paddingHead") + list.num("paddingTail");
    this.root.rest();
    this.root.h = Math.min(tall + this.root.h, SCREEN_HEIGHT - HEIGHT_MARGIN);
    this.long = tall;
    const cell = list.to("cellPrefab");
    this.content.children.length = 0;
    // a 103rd song's members have two side cards (PlayReportItemData.IsSide2)
    const isSide2 = live.set.music.term < 104;
    members.forEach((m, i) => {
      const [col, row] = [i % perRow, Math.floor(i / perRow)];
      const r = [...cell.def.r!];
      [r[0], r[1], r[2], r[3]] = [0.5, 1, 0.5, 1];
      r[4] = (cw + across) * (col - (perRow - 1) / 2);
      r[5] = -(list.num("paddingHead") + row * (ch + spacing) + ch / 2);
      const n = screen.copy(cell, r);
      n.active = true;
      n.parent = this.content;
      this.content.children.push(n);
      this.panel(n, m, isSide2);
    });

    // the total, and LOVE after it: where the number ends, or its box if that's shorter (+ LOVE_LABEL_MARGIN)
    const num = p.to("totalScore");
    num.txt!.text = live.score.total.toLocaleString("en-US");
    p.to("loveLabel").x = Math.min(num.w, num.preferred()[0]) + LOVE_MARGIN;

    // PlayReportModel.GetMoodGraphData, GetTotalGraphData: in whole seconds; the mood from -100 to 100, the LOVE from 0
    const sec = (ms: number) => Math.trunc(ms / 1000);
    const moods = report.mood.map(([t, v]): Point => [sec(t), v]);
    const scores = report.score.map(([t, v]): Point => [sec(t), Number(v)]);
    const moodMin: Point = [Math.min(...moods.map((q) => q[0])), -100];
    const moodMax: Point = [Math.max(...moods.map((q) => q[0])), 100];
    const scoreMax: Point = [Math.max(...scores.map((q) => q[0])), Math.max(...scores.map((q) => q[1]))];
    this.mood = moods.map((q) => scale(q, moodMin, moodMax));
    this.score = scores.map((q) => scale(q, [0, 0], scoreMax));

    // MoodLineGraph.SetupStartEndObject, ScoreLineGraph.SpecialAppealObject: placed by localPosition, in the graphs' area
    const mg = screen.scripts("MoodLineGraph")[0];
    const area = this.size(mg.to("_graphArea"));
    for (const [f, q] of [["_startObject", moods[0]], ["_endObject", moods[moods.length - 1]]] as const) {
      const n = mg.to(f);
      n.y = this.local(n, 0, ((q[1] + 100) / 200 - 0.5) * area[1])[1];
    }
    const appeal = p.to("specialAppealObj");
    const [at, value] = report.appeal;
    appeal.active = value > 0n || at > 0;
    if (appeal.active) {
      const [x, y] = scale([at / 1000, Number(value)], [0, 0], scoreMax);
      [appeal.x, appeal.y] = this.local(appeal, (x - 0.5) * area[0], (y - 0.5) * area[1]);
    }

    // a SectionView each under the graph: a line where the section began, its icon under it (ConvertGraphXToUiX)
    const parent = p.to("_graphViewParent");
    for (const v of this.sections.splice(0)) {
      parent.children.splice(parent.children.indexOf(v), 1);
      for (const n of v.all()) screen.paint.delete(n);
    }
    const prefab = p.to("_sectionViewPrefab");
    const view = screen.scripts("SectionView")[0];
    const lineWidth = screen.scripts("LineRenderer").find((s) => s.node === view.to("_lineRenderer"))!.num("lineWidth");
    const width = this.size(parent)[0];
    [0, ...live.sectionTimes].forEach((t, i) => {
      const x = t / scoreMax[0];
      const v = screen.copy(prefab);
      v.active = true;
      v.parent = parent;
      parent.children.push(v);
      this.sections.push(v);
      screen.paint.set(this.inCopy(v, view.to("_lineRenderer")), (batch, n) => drawLine(batch, screen.white, n, [[x, 0], [x, 1]], lineWidth, SECTION_LINE));
      const icon = this.inCopy(v, view.to("_sectionIcon"));
      this.picture(icon, this.pictures.section(live.sectionIcon(i)));
      icon.active = true;
      icon.x = (x - 0.5) * width;
    });
  }

  /** CharacterPanel.Initialize: a member's frame, its cards and their uses, and whether it's the song's center or a singer */
  private panel(row: UiNode, m: ReportMember, isSide2: boolean): void {
    const s = this.screen.script("CharacterPanel");
    const at = (field: string) => this.inCopy(row, s.to(field));
    const show = (field: string, on: boolean) => (at(field).active = on);
    const looks = this.looks(m);
    const pic = (name: string | null) => (name ? this.pictures.single(name) : null);
    // a card, or the empty place and no count
    const card = (view: string, empty: string, count: string | null, k: number) => {
      const c = m.cards[k];
      show(empty, !c);
      if (!c) {
        if (count) show(count, false);
        return;
      }
      // CardView.Initialize (0x4A64DA8): the art, the plain small frame (GetCardFrameSmallAddress), the skill's icon and its cost
      const v = at(view);
      const face = faceOf(v);
      showCard(face, c, this.pictures, c.skill?.data.cost ?? 0, null);
      const n = (x: number) => String(x).padStart(2, "0");
      this.picture(face.frame, this.pictures.sprite(`image_card_frame_small_${n(c.def.rarity)}_${n(c.def.style)}`) ?? null);
      v.find("ImageCardMask").active = false;
    };
    if (m.chara < FREE) {
      for (const f of ["charaImage", "mainImage", "nameImage", "cardMainObj"]) show(f, true);
      show("freeIconImage", false);
      card("mainCardView", "mainEmptyObj", null, 0);
      card("side1CardView", "side1EmptyObj", "side1NumObj", 1);
      // two side cards: the side mark over the first; one: over the second, with the icon
      show("side2Obj", isSide2);
      show("side1Image", isSide2);
      show("side2Image", !isSide2);
      show("iconImage", !isSide2);
      this.picture(at(isSide2 ? "side1Image" : "side2Image"), pic(looks.side));
      if (!isSide2) this.picture(at("iconImage"), pic(looks.icon));
      if (isSide2) card("side2CardView", "side2EmptyObj", "side2NumObj", 2);
      show("centerObj", m.position === 1);
      show("singerObj", m.position === 2);
      this.picture(at("charaFrame"), pic(looks.frame));
      const body = pic(looks.body);
      this.picture(at("charaImage"), body);
      if (body) {
        const k = s.num("charaImageScale");
        [at("charaImageRect").w, at("charaImageRect").h] = [body.full[0] * k, body.full[1] * k];
      }
      this.picture(at("mainImage"), pic(looks.main));
      this.picture(at("nameImage"), pic(looks.name));
    } else {
      // a free place, or the lent card
      for (const f of ["side2Image", "iconImage", "charaImage", "mainImage", "nameImage", "cardMainObj"]) show(f, false);
      show("side1Image", true);
      show("freeIconImage", true);
      this.picture(at("side1Image"), pic(looks.side));
      if (m.chara === FRIEND && m.cards[1]) this.friend(row);
      card("side1CardView", "side1EmptyObj", "side1NumObj", 1);
      if (m.cards[2]) card("side2CardView", "side2EmptyObj", "side2NumObj", 2);
      else {
        if (m.chara === FRIEND) show("side2Obj", false);
        show("side2EmptyObj", true);
        show("side2NumObj", false);
      }
      show("centerObj", false);
      show("singerObj", false);
      this.picture(at("charaFrame"), pic(looks.frame));
      this.picture(at("freeIconImage"), pic(looks.icon));
    }
    // "N回": the counter reads as nothing in English
    m.uses.forEach((n, k) => (at(["mainNumLabel", "side1NumLabel", "side2NumLabel"][k]).txt!.text = `${n}${en("回")}`));
  }

  /**
   * The lent card's row: the frame's bottom edge goes up by a tenth of its height (friendFrameStretchSetter), the side card's grid
   * becomes the frame's size times friendFrameSizeRate in its middle (lower by a quarter of what the frame lost), with cells as big,
   * FRIEND is written, the frame takes friendFrameColor and the count goes to the card's bottom right corner.
   */
  private friend(row: UiNode): void {
    const { screen } = this;
    const s = screen.script("CharacterPanel");
    const at = (field: string) => this.inCopy(row, s.to(field));
    const frame = at("charaFrame");
    const [fw, fh] = this.size(frame, row);
    const cut = fh * s.num("friendFrameStretchSetter");
    // set_offsetMin(x, cut): the top edge stays
    const top = frame.y + frame.h * (1 - frame.pivot[1]);
    frame.h = top - cut;
    frame.y = cut + frame.h * frame.pivot[1];
    const rate = s.num("friendFrameSizeRate");
    const [w, h] = this.size(frame, row).map((v) => v * rate);
    const [cx, cy] = this.centreOf(frame, row);
    const swap = (old: UiNode, r: number[], own = {}) => {
      const n = screen.copy(screen.nodes[old.index], r, own);
      n.parent = old.parent;
      old.parent!.children.splice(old.parent!.children.indexOf(old), 1, n);
    };
    const grid = at("side1GridLayoutGroup");
    swap(grid, [0.5, 0.5, 0.5, 0.5, cx, cy - cut * 0.25, w, h, 0.5, 0.5], { lay: { ...grid.def.lay!, CellSize: [w, h] } });
    at("side1Image").active = false;
    at("friendText").active = true;
    const c = (s.raw("friendFrameColor") as { rgba: number }).rgba;
    frame.img!.color = [(c & 255) / 255, ((c >>> 8) & 255) / 255, ((c >>> 16) & 255) / 255, (c >>> 24) / 255];
    const count = at("sub1Count");
    const k = s.num("friendAnchoredPositionSetter");
    swap(count, [1, 0, 1, 0, -fw * k, fw * k, count.w, count.h, 1, 0]);
    at("freeIconImage").active = false;
  }

  // --- where things are, from the prefab's rectangles (as the walk in Screen.draw works them out)
  /** a node's size, from its parent's; the row's (or the popup's) own at the top */
  private size(n: UiNode, upTo: UiNode | null = null): [number, number] {
    if (!n.parent || n === upTo) return [n.w, n.h];
    const r = n.def.r!;
    const [pw, ph] = this.size(n.parent, upTo);
    return [(r[2] - r[0]) * pw + n.w, (r[3] - r[1]) * ph + n.h];
  }
  /** the anchored position that puts a node's pivot at (x, y) from its parent's pivot (Transform.set_localPosition) */
  private local(n: UiNode, x: number, y: number): Point {
    const r = n.def.r!;
    const [pw, ph] = this.size(n.parent!);
    const [ppx, ppy] = n.parent!.pivot;
    return [x - (r[0] + (r[2] - r[0]) * n.pivot[0] - ppx) * pw, y - (r[1] + (r[3] - r[1]) * n.pivot[1] - ppy) * ph];
  }
  /** a node's middle, from its row's pivot */
  private centreOf(n: UiNode, row: UiNode): Point {
    let [x, y] = [0, 0];
    for (let k = n; k !== row; k = k.parent!) {
      const r = k.def.r!;
      const [pw, ph] = this.size(k.parent!, row);
      const [ppx, ppy] = k.parent!.pivot;
      const [w, h] = this.size(k, row);
      x += k.x + (r[0] + (r[2] - r[0]) * k.pivot[0] - ppx) * pw + (k === n ? (0.5 - k.pivot[0]) * w : 0);
      y += k.y + (r[1] + (r[3] - r[1]) * k.pivot[1] - ppy) * ph + (k === n ? (0.5 - k.pivot[1]) * h : 0);
    }
    return [x, y];
  }
  /** the node of a copy that was `prefab` in the prefab */
  private inCopy(copy: UiNode, prefab: UiNode): UiNode {
    for (const n of copy.all()) if (n.index === prefab.index) return n;
    throw new Error(`no ${prefab.name} in the copy`);
  }
  /** Image.set_sprite; one the game has no picture for shows nothing */
  private picture(n: UiNode, p: Picture | null): void {
    n.img!.sprite = p;
    n.img!.on = !!p;
  }
}
